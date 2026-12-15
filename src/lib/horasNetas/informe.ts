import ExcelJS from 'exceljs'

// ════════════════════════════════════════════════════════════════════
// Informe de HORAS NETAS (mismo formato del Excel de septiembre 2026)
//
// Se arma desde "filas de matriz": una por colaborador y día, con las horas
// totales del día, las extras/recargos y la novedad. Las filas pueden venir de
// la matriz que llenan las operaciones o de las marcaciones de la app.
// Este módulo no usa nada del servidor: funciona también en el navegador.
// ════════════════════════════════════════════════════════════════════

/** Extras y recargos en el orden de la matriz: 11001 11002 11330 11331 11501 11344 11345 */
export type ExtrasRecargos = [number, number, number, number, number, number, number]

export interface FilaMatriz {
    /** AAAA-MM-DD */
    fecha: string
    cedula: number
    nombre: string
    /** Operación ya normalizada (mayúsculas, sin espacios dobles). */
    operacion: string
    /** Horas totales del día (OUT − IN − almuerzo). */
    horas: number
    extras: ExtrasRecargos
    novedad: string
    /** Hoja de la matriz de donde salió la fila (solo al leer matrices). */
    hojaOrigen?: string
}

const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE']
const MESES_CORTO = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC']

/** Operaciones escritas de varias formas en las matrices → un solo nombre. */
const UNIFICAR_OPERACION: Record<string, string> = {
    'ALKOSTO ALMACENAMINETO': 'ALKOSTO ALMACENAMIENTO',
    'NAZARA FOOD': 'NASARAFOOD SAS',
    RAMO: 'RAMO EXPORTACION',
}

export const SIN_OPERACION = 'SIN OPERACIÓN'

/** Mayúsculas, sin espacios raros (incluye los espacios "en" que trae la matriz). */
export function normalizarOperacion(op: string | null | undefined): string {
    const limpio = (op ?? '').replace(/[  -​]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase()
    if (!limpio) return SIN_OPERACION
    return UNIFICAR_OPERACION[limpio] ?? limpio
}

/** ¿La novedad descuenta horas? AUSENTISMO, AUSENTISMO1, AUSENTISMO 1, LIC NO REMUNERADA, LIC_NO_REMUNERADA… */
export function novedadDescuenta(novedad: string | null | undefined): boolean {
    const n = (novedad ?? '').normalize('NFD').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
    return n.startsWith('AUSENTISMO') || n.startsWith('LICNOREMUNERADA') || n.startsWith('LICENCIANOREMUNERADA')
}

// ─── Agregación ─────────────────────────────────────────────────────

interface Acumulado {
    op: string
    ced: number
    nombre: string
    tot: number
    dias: number
    desc: number
    ex: number[]
    h1: number
    h2: number
}

function nuevoAcumulado(op: string, ced: number, nombre: string): Acumulado {
    return { op, ced, nombre, tot: 0, dias: 0, desc: 0, ex: [0, 0, 0, 0, 0, 0, 0], h1: 0, h2: 0 }
}

function sumar(a: Acumulado, f: FilaMatriz, quincena: 1 | 2) {
    a.tot += f.horas
    if (quincena === 1) a.h1 += f.horas
    else a.h2 += f.horas
    for (let i = 0; i < 7; i++) a.ex[i] += f.extras[i]
    if (novedadDescuenta(f.novedad)) {
        a.dias += 1
        a.desc += f.horas
    }
}

/** Una fila por (operación, cédula). */
function agrupar(filas: FilaMatriz[], quincena: 1 | 2 | null): Map<string, Acumulado> {
    const mapa = new Map<string, Acumulado>()
    for (const f of filas) {
        const q = Number(f.fecha.slice(8, 10)) <= 15 ? 1 : 2
        if (quincena && q !== quincena) continue
        const clave = `${f.operacion}::${f.cedula}`
        let a = mapa.get(clave)
        if (!a) {
            a = nuevoAcumulado(f.operacion, f.cedula, f.nombre)
            mapa.set(clave, a)
        }
        sumar(a, f, q)
    }
    return mapa
}

function porOperacion(datos: Map<string, Acumulado>) {
    const grupos = new Map<string, Acumulado[]>()
    for (const d of datos.values()) {
        const lista = grupos.get(d.op) ?? []
        lista.push(d)
        grupos.set(d.op, lista)
    }
    const horas = (op: string) => grupos.get(op)!.reduce((s, d) => s + d.tot, 0)
    const orden = [...grupos.keys()].sort((a, b) => horas(b) - horas(a) || a.localeCompare(b))
    for (const op of orden) grupos.get(op)!.sort((a, b) => a.nombre.localeCompare(b.nombre) || a.ced - b.ced)
    return { grupos, orden }
}

const unicos = (datos: Map<string, Acumulado>) => new Set([...datos.values()].map((d) => d.ced)).size
function enVarias(datos: Map<string, Acumulado>) {
    const c = new Map<number, number>()
    for (const d of datos.values()) c.set(d.ced, (c.get(d.ced) ?? 0) + 1)
    return [...c.values()].filter((n) => n > 1).length
}
const suma = (lista: Acumulado[], f: (d: Acumulado) => number) => lista.reduce((s, d) => s + f(d), 0)

// ─── Estilos ────────────────────────────────────────────────────────

const AZUL = 'FF1F4E78'
const CELESTE = 'FFDDEBF7'
const FH = '#,##0.0;\\-#,##0.0;"-"'
const FD = '0;\\-0;"-"'
const BORDE: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFBFBFBF' } },
    bottom: { style: 'thin', color: { argb: 'FFBFBFBF' } },
    left: { style: 'thin', color: { argb: 'FFBFBFBF' } },
    right: { style: 'thin', color: { argb: 'FFBFBFBF' } },
}
const LEYENDA =
    'H.E.D extra diurna · H.E.N extra nocturna · E.F.D extra festiva diurna · E.F.N extra festiva nocturna · R.N recargo nocturno · R.F.N recargo festivo nocturno · R.F recargo festivo'

type Valor = string | number | null | { formula: string }
type Estilo = 'normal' | 'sub' | 'general'

const col = (n: number) => {
    let s = ''
    while (n > 0) {
        const m = (n - 1) % 26
        s = String.fromCharCode(65 + m) + s
        n = Math.floor((n - 1) / 26)
    }
    return s
}
const fx = (formula: string) => ({ formula })

function titulo(ws: ExcelJS.Worksheet, texto: string, sub?: string) {
    const c = ws.getCell('A1')
    c.value = texto
    c.font = { bold: true, size: 12 }
    ws.getRow(1).height = 15.5
    if (sub) {
        ws.getCell('A2').value = sub
        ws.getCell('A2').font = { size: 9 }
    }
}

function encabezado(ws: ExcelJS.Worksheet, fila: number, valores: string[], alto?: number) {
    valores.forEach((v, i) => {
        const c = ws.getCell(fila, i + 1)
        c.value = v
        c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } }
        c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
        c.border = BORDE
    })
    if (alto) ws.getRow(fila).height = alto
}

function fila(ws: ExcelJS.Worksheet, n: number, valores: Valor[], formatos: (string | null)[], estilo: Estilo = 'normal') {
    valores.forEach((v, i) => {
        const c = ws.getCell(n, i + 1)
        c.value = v as ExcelJS.CellValue
        if (estilo !== 'general') c.border = BORDE
        const f = formatos[i]
        if (f) c.numFmt = f
        if (estilo === 'sub') {
            c.font = { bold: true }
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CELESTE } }
        } else if (estilo === 'general') {
            c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } }
        }
    })
}

function nota(ws: ExcelJS.Worksheet, n: number, texto: string) {
    ws.getCell(n, 1).value = texto
    ws.getCell(n, 1).font = { size: 9 }
}

function seccion(ws: ExcelJS.Worksheet, n: number, texto: string) {
    ws.getCell(n, 1).value = texto
    ws.getCell(n, 1).font = { bold: true, color: { argb: AZUL } }
}

function anchos(ws: ExcelJS.Worksheet, valores: Record<string, number>) {
    for (const [c, w] of Object.entries(valores)) ws.getColumn(c).width = w
}

// ─── Informe ────────────────────────────────────────────────────────

export interface ResumenPeriodo {
    personas: number
    operaciones: number
    horas: number
    dias: number
    descontar: number
    netas: number
    extras: number
    recargos: number
}

export interface InformeHorasNetas {
    buffer: ArrayBuffer
    nombreArchivo: string
    /** Resumen de 1Q, 2Q y mes (las quincenas sin datos no aparecen). */
    resumen: { etiqueta: string; datos: ResumenPeriodo }[]
}

function resumir(datos: Map<string, Acumulado>): ResumenPeriodo {
    const l = [...datos.values()]
    const horas = suma(l, (d) => d.tot)
    const descontar = suma(l, (d) => d.desc)
    return {
        personas: unicos(datos),
        operaciones: new Set(l.map((d) => d.op)).size,
        horas,
        dias: suma(l, (d) => d.dias),
        descontar,
        netas: horas - descontar,
        extras: suma(l, (d) => d.ex[0] + d.ex[1] + d.ex[2] + d.ex[3]),
        recargos: suma(l, (d) => d.ex[4] + d.ex[5] + d.ex[6]),
    }
}

/**
 * Arma el Excel de horas netas. Las quincenas se separan por el día de la fecha
 * (1–15 y 16–fin). Si solo hay datos de una quincena, se omiten las hojas del mes y de la otra.
 */
export async function generarInformeHorasNetas(filas: FilaMatriz[]): Promise<InformeHorasNetas> {
    if (filas.length === 0) throw new Error('No hay filas con cédula para armar el informe.')

    // Mes del informe: el que más filas tiene
    const conteo = new Map<string, number>()
    for (const f of filas) conteo.set(f.fecha.slice(0, 7), (conteo.get(f.fecha.slice(0, 7)) ?? 0) + 1)
    const mesClave = [...conteo.entries()].sort((a, b) => b[1] - a[1])[0][0]
    const anio = mesClave.slice(0, 4)
    const mesIdx = Number(mesClave.slice(5, 7)) - 1
    const MES = MESES[mesIdx]
    const MC = MESES_CORTO[mesIdx]
    const ultimoDia = new Date(Number(anio), mesIdx + 1, 0).getDate()
    const delMes = filas.filter((f) => f.fecha.startsWith(mesClave))

    const Q1 = agrupar(delMes, 1)
    const Q2 = agrupar(delMes, 2)
    const MESD = agrupar(delMes, null)
    const hay1 = Q1.size > 0
    const hay2 = Q2.size > 0
    const completo = hay1 && hay2

    const periodos: { titulo: string; datos: Map<string, Acumulado> }[] = []
    if (hay1) periodos.push({ titulo: `PRIMERA QUINCENA (1 AL 15 ${MC})`, datos: Q1 })
    if (hay2) periodos.push({ titulo: `SEGUNDA QUINCENA (16 AL ${ultimoDia} ${MC})`, datos: Q2 })
    if (completo) periodos.push({ titulo: `MES COMPLETO ${MES}`, datos: MESD })

    const wb = new ExcelJS.Workbook()
    wb.creator = 'Inlotrans'

    // ── HORAS NETAS ──
    {
        const ws = wb.addWorksheet('HORAS NETAS')
        titulo(
            ws,
            `HORAS LABORADAS NETAS (SIN AUSENTISMOS NI LICENCIAS NO REMUNERADAS) POR OPERACIÓN - ${MES} ${anio}`,
            'Se descuentan las horas registradas en días con novedad AUSENTISMO, AUSENTISMO1 o LIC. NO REMUNERADA.',
        )
        let r = 4
        const F = [null, null, FH, FD, FH, FH]
        for (const p of periodos) {
            const { grupos, orden } = porOperacion(p.datos)
            seccion(ws, r, p.titulo)
            encabezado(ws, r + 1, ['OPERACIÓN', 'PERSONAS', 'HORAS TOTALES', 'DÍAS AUSENTISMO + LIC. NO REMUNERADA', 'HORAS A DESCONTAR', 'HORAS LABORADAS NETAS'], 30)
            r += 2
            const ini = r
            for (const op of orden) {
                const ps = grupos.get(op)!
                fila(ws, r, [op, ps.length, suma(ps, (d) => d.tot), suma(ps, (d) => d.dias), suma(ps, (d) => d.desc), fx(`C${r}-E${r}`)], F)
                r++
            }
            fila(ws, r, ['TOTAL', unicos(p.datos), fx(`SUM(C${ini}:C${r - 1})`), fx(`SUM(D${ini}:D${r - 1})`), fx(`SUM(E${ini}:E${r - 1})`), fx(`SUM(F${ini}:F${r - 1})`)], F, 'sub')
            r += 3
        }
        anchos(ws, { A: 30, B: 14, C: 14, D: 20, E: 14, F: 16 })
    }

    // ── DETALLES por operación ──
    const CAB_BASE = ['HORAS\nTOTALES', 'DÍAS AUSENT.\n+ LIC. NO REM.', 'HORAS A\nDESCONTAR', 'HORAS\nLABORADAS NETAS', 'H.E.D\n(11001)', 'H.E.N\n(11002)', 'E.F.D\n(11330)', 'E.F.N\n(11331)', 'TOTAL\nEXTRAS', 'R.N\n(11501)', 'R.F.N\n(11344)', 'R.F\n(11345)', 'TOTAL\nRECARGOS']
    const detalle = (nombre: string, tituloHoja: string, datos: Map<string, Acumulado>, mes: boolean) => {
        const ws = wb.addWorksheet(nombre)
        titulo(ws, tituloHoja, LEYENDA)
        const cab = ['OPERACIÓN', 'CÉDULA', 'NOMBRE', ...(mes ? ['HORAS 1Q', 'HORAS 2Q'] : []), ...CAB_BASE]
        const n = cab.length
        const o = mes ? 2 : 0
        const c = (k: number) => col(k + o)
        encabezado(ws, 4, cab, 42)
        const F: (string | null)[] = [null, null, null, ...(mes ? [FH, FH] : []), FH, FD, FH, FH, ...Array(9).fill(FH)]
        const { grupos, orden } = porOperacion(datos)
        let r = 5
        const subs: number[] = []
        for (const op of orden) {
            const ini = r
            for (const d of grupos.get(op)!) {
                const e = d.ex
                fila(ws, r, [
                    op, d.ced, d.nombre, ...(mes ? [d.h1, d.h2] : []),
                    d.tot, d.dias, d.desc, fx(`${c(4)}${r}-${c(6)}${r}`),
                    e[0], e[1], e[2], e[3], fx(`SUM(${c(8)}${r}:${c(11)}${r})`),
                    e[4], e[5], e[6], fx(`SUM(${c(13)}${r}:${c(15)}${r})`),
                ], F)
                r++
            }
            const totales: Valor[] = []
            for (let k = 4; k <= n; k++) totales.push(fx(`SUM(${col(k)}${ini}:${col(k)}${r - 1})`))
            fila(ws, r, [`SUBTOTAL ${op}`, fx(`COUNTA(B${ini}:B${r - 1})&" personas"`), null, ...totales], F, 'sub')
            subs.push(r)
            r += 2
        }
        const fin = r - 2
        const generales: Valor[] = []
        for (let k = 4; k <= n; k++) generales.push(fx(subs.map((s) => `${col(k)}${s}`).join('+')))
        fila(ws, r, ['TOTAL GENERAL', null, null, ...generales], F, 'general')
        if (mes) nota(ws, r + 2, 'Si una persona trabajó en varias operaciones, aparece en cada una solo con lo que hizo allí.')
        ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 4 }]
        ws.autoFilter = `A4:${col(n)}${fin}`
        anchos(ws, { A: 28, B: 13, C: 40 })
        for (let k = 4; k <= n; k++) ws.getColumn(k).width = 12.5
    }
    if (completo) detalle('DETALLE MES', `DETALLE POR PERSONA: HORAS, EXTRAS Y RECARGOS - ${MES} ${anio} (MES COMPLETO)`, MESD, true)
    if (hay1) detalle('DETALLE 1Q', `DETALLE POR PERSONA: HORAS, EXTRAS Y RECARGOS - 1Q ${MES} (1 AL 15)`, Q1, false)
    if (hay2) detalle('DETALLE 2Q', `DETALLE POR PERSONA: HORAS, EXTRAS Y RECARGOS - 2Q ${MES} (16 AL ${ultimoDia})`, Q2, false)

    // ── DETALLE UNIFICADO (1Q + 2Q en una fila por persona y operación) ──
    if (completo) {
        const ws = wb.addWorksheet('DETALLE UNIFICADO')
        titulo(ws, `DETALLE POR PERSONA UNIFICADO 1Q + 2Q: HORAS, EXTRAS Y RECARGOS - ${MES} ${anio}`, LEYENDA)
        encabezado(ws, 4, ['OPERACIÓN', 'CÉDULA', 'NOMBRE', 'HORAS 1Q', 'HORAS 2Q', ...CAB_BASE, 'TAMBIÉN TRABAJÓ EN'], 42)
        const F: (string | null)[] = [null, null, null, FH, FH, FH, FD, FH, FH, ...Array(9).fill(FH), null]
        const opsPersona = new Map<number, string[]>()
        for (const d of MESD.values()) opsPersona.set(d.ced, [...(opsPersona.get(d.ced) ?? []), d.op])
        const { grupos, orden } = porOperacion(MESD)
        let r = 5
        const subs: number[] = []
        for (const op of orden) {
            const ini = r
            for (const d of grupos.get(op)!) {
                const e = d.ex
                const otras = (opsPersona.get(d.ced) ?? []).filter((o) => o !== op).sort().join(', ') || null
                fila(ws, r, [
                    op, d.ced, d.nombre, d.h1, d.h2, fx(`D${r}+E${r}`), d.dias, d.desc, fx(`F${r}-H${r}`),
                    e[0], e[1], e[2], e[3], fx(`SUM(J${r}:M${r})`), e[4], e[5], e[6], fx(`SUM(O${r}:Q${r})`), otras,
                ], F)
                r++
            }
            const totales: Valor[] = []
            for (let k = 4; k <= 18; k++) totales.push(fx(`SUM(${col(k)}${ini}:${col(k)}${r - 1})`))
            fila(ws, r, [`SUBTOTAL ${op}`, fx(`COUNTA(B${ini}:B${r - 1})&" personas"`), null, ...totales, null], F, 'sub')
            subs.push(r)
            r += 2
        }
        const fin = r - 2
        const generales: Valor[] = []
        for (let k = 4; k <= 18; k++) generales.push(fx(subs.map((s) => `${col(k)}${s}`).join('+')))
        fila(ws, r, ['TOTAL GENERAL', `${unicos(MESD)} personas únicas`, null, ...generales, null], F, 'general')
        nota(ws, r + 2, 'Cada persona aparece una vez por operación con la 1Q y la 2Q sumadas. Si trabajó en varias operaciones, la última columna dice en cuáles más.')
        ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 4 }]
        ws.autoFilter = `A4:S${fin}`
        anchos(ws, { A: 28, B: 13, C: 40, S: 34 })
        for (let k = 4; k <= 18; k++) ws.getColumn(k).width = 12.5
    }

    // ── RECARGOS X OPERACION ──
    {
        const ws = wb.addWorksheet('RECARGOS X OPERACION')
        titulo(ws, `HORAS EXTRA Y RECARGOS POR OPERACIÓN - ${MES} ${anio}`, LEYENDA)
        const F: (string | null)[] = [null, null, ...Array(10).fill(FH)]
        let r = 4
        for (const p of periodos) {
            const { grupos, orden } = porOperacion(p.datos)
            seccion(ws, r, p.titulo)
            encabezado(ws, r + 1, ['OPERACIÓN', 'PERSONAS', 'HORAS TOTALES', 'H.E.D\n(11001)', 'H.E.N\n(11002)', 'E.F.D\n(11330)', 'E.F.N\n(11331)', 'TOTAL EXTRAS', 'R.N\n(11501)', 'R.F.N\n(11344)', 'R.F\n(11345)', 'TOTAL RECARGOS'], 30)
            r += 2
            const ini = r
            for (const op of orden) {
                const ps = grupos.get(op)!
                const e = [0, 1, 2, 3, 4, 5, 6].map((j) => suma(ps, (d) => d.ex[j]))
                fila(ws, r, [op, ps.length, suma(ps, (d) => d.tot), e[0], e[1], e[2], e[3], fx(`SUM(D${r}:G${r})`), e[4], e[5], e[6], fx(`SUM(I${r}:K${r})`)], F)
                r++
            }
            const totales: Valor[] = []
            for (let k = 3; k <= 12; k++) totales.push(fx(`SUM(${col(k)}${ini}:${col(k)}${r - 1})`))
            fila(ws, r, ['TOTAL', unicos(p.datos), ...totales], F, 'sub')
            r += 3
        }
        ws.views = [{ state: 'frozen', xSplit: 1, ySplit: 3 }]
        anchos(ws, { A: 30, B: 11 })
        for (let k = 3; k <= 12; k++) ws.getColumn(k).width = 12
    }

    // ── COMPARATIVO DEL MES ──
    if (completo) {
        const ws = wb.addWorksheet(`${MES} COMPLETO`)
        titulo(ws, `COMPARATIVO HORAS Y PERSONAS POR OPERACIÓN - ${MES} ${anio}`)
        encabezado(ws, 3, ['OPERACIÓN', 'HORAS 1Q', 'HORAS 2Q', 'HORAS MES', 'PERSONAS 1Q', 'PERSONAS 2Q', 'PERSONAS MES'])
        const G1 = porOperacion(Q1).grupos
        const G2 = porOperacion(Q2).grupos
        const { grupos: GM, orden } = porOperacion(MESD)
        const F = [null, '#,##0.0', '#,##0.0', '#,##0.0', null, null, null]
        let r = 4
        for (const op of orden) {
            const l1 = G1.get(op) ?? []
            const l2 = G2.get(op) ?? []
            fila(ws, r, [op, suma(l1, (d) => d.tot), suma(l2, (d) => d.tot), fx(`B${r}+C${r}`), l1.length, l2.length, GM.get(op)!.length], F)
            r++
        }
        fila(ws, r, ['TOTAL', fx(`SUM(B4:B${r - 1})`), fx(`SUM(C4:C${r - 1})`), fx(`SUM(D4:D${r - 1})`), unicos(Q1), unicos(Q2), unicos(MESD)], F, 'sub')
        nota(ws, r + 2, 'Nota: los totales de personas son personas únicas; quien trabajó en varias operaciones cuenta una sola vez.')
        anchos(ws, { A: 32, B: 13, C: 13, D: 13, E: 13, F: 13, G: 14 })
    }

    // ── CONSOLIDADOS por quincena ──
    const consolidado = (nombre: string, etiqueta: string, datos: Map<string, Acumulado>) => {
        const ws = wb.addWorksheet(nombre)
        titulo(ws, `CONSOLIDADO HORAS POR OPERACIÓN - ${etiqueta}`)
        encabezado(ws, 3, ['OPERACIÓN', 'HORAS TOTALES', 'N° PERSONAS'])
        const { grupos, orden } = porOperacion(datos)
        let r = 4
        for (const op of orden) {
            fila(ws, r, [op, suma(grupos.get(op)!, (d) => d.tot), grupos.get(op)!.length], [null, '#,##0.0', null])
            r++
        }
        fila(ws, r, ['TOTAL', fx(`SUM(B4:B${r - 1})`), unicos(datos)], [null, '#,##0.0', null], 'sub')
        nota(ws, r + 2, `Nota: el total de personas (${unicos(datos)}) son personas únicas. ${enVarias(datos)} personas trabajaron en más de una operación, por eso la columna sumada da más.`)
        anchos(ws, { A: 32, B: 16, C: 14 })
    }
    if (hay1) consolidado(`1Q ${MC}`, `1Q ${MES} ${anio}`, Q1)
    if (hay2) consolidado(`2Q ${MC}`, `2Q ${MES} ${anio}`, Q2)

    const resumen: InformeHorasNetas['resumen'] = []
    if (hay1) resumen.push({ etiqueta: '1Q', datos: resumir(Q1) })
    if (hay2) resumen.push({ etiqueta: '2Q', datos: resumir(Q2) })
    if (completo) resumen.push({ etiqueta: 'Mes', datos: resumir(MESD) })

    const mesNombre = MES.charAt(0) + MES.slice(1).toLowerCase()
    const sufijo = completo ? `${anio}` : `${hay1 ? '1Q' : '2Q'}_${anio}`
    const buffer = (await wb.xlsx.writeBuffer()) as ArrayBuffer
    return { buffer, nombreArchivo: `${mesNombre}_horas_netas_${sufijo}.xlsx`, resumen }
}
