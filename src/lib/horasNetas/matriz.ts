import JSZip from 'jszip'
import { normalizarOperacion, SIN_OPERACION, type ExtrasRecargos, type FilaMatriz } from './informe'

// ════════════════════════════════════════════════════════════════════
// Lectura de la MATRIZ de horas (el Excel que llenan las operaciones).
//
// Se lee el .xlsx directamente (es un zip con XML) en vez de cargarlo con una
// librería de Excel: algunas matrices traen fórmulas y estilos que agotan la
// memoria. Funciona en el navegador, así que la matriz no sale del equipo.
//
// Columnas esperadas (se buscan por el título de la fila de encabezados):
// FECHA · CEDULA · NOMBRE · IN · OUT · ALMUERZO · HORAS TOTALES ·
// 11001 11002 11330 11331 11501 11344 11345 · OPERACIÓN · NOVEDAD
// ════════════════════════════════════════════════════════════════════

export interface LecturaMatriz {
    filas: FilaMatriz[]
    hojas: string[]
    /** Datos que se tomaron con un supuesto (para avisar). */
    avisos: string[]
    /** Filas con entrada y salida pero sin horas: se calcularon con la fórmula de la matriz. */
    recalculadas: string[]
}

const CODIGOS = ['11001', '11002', '11330', '11331', '11501', '11344', '11345']

function decodificar(xml: string): string {
    return xml
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&amp;/g, '&')
}

/** Texto de un <si> o <is>: concatena todos los <t>. */
function textoDe(fragmento: string): string {
    let s = ''
    for (const m of fragmento.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) s += m[1]
    return decodificar(s)
}

function columnaANumero(ref: string): number {
    const letras = ref.replace(/[0-9]/g, '')
    let n = 0
    for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64)
    return n
}

type Celda = { valor: string | number | null; formulaSinValor: boolean }

function* filasDeHoja(xml: string, compartidas: string[]): Generator<{ numero: number; celdas: Map<number, Celda> }> {
    for (const fm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
        const numero = Number(/\br="(\d+)"/.exec(fm[1])?.[1] ?? 0)
        const celdas = new Map<number, Celda>()
        const cuerpo = fm[2] ?? ''
        for (const cm of cuerpo.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
            const attrs = cm[1]
            const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1]
            if (!ref) continue
            const tipo = /\bt="([^"]+)"/.exec(attrs)?.[1] ?? 'n'
            const dentro = cm[2] ?? ''
            const tieneFormula = /<f\b/.test(dentro)
            const v = /<v>([\s\S]*?)<\/v>/.exec(dentro)?.[1]
            let valor: string | number | null = null
            if (tipo === 's' && v !== undefined) valor = compartidas[Number(v)] ?? ''
            else if (tipo === 'inlineStr') valor = textoDe(dentro)
            else if (tipo === 'str' || tipo === 'e') valor = v !== undefined ? decodificar(v) : null
            else if (tipo === 'b') valor = v === '1' ? 1 : 0
            else if (v !== undefined && v !== '') valor = Number(v)
            celdas.set(columnaANumero(ref), { valor, formulaSinValor: tieneFormula && v === undefined })
        }
        yield { numero, celdas }
    }
}

function normalizarTitulo(v: unknown): string {
    return String(v ?? '')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase()
}

function numero(v: string | number | null | undefined): number | null {
    if (v === null || v === undefined || v === '') return 0
    if (typeof v === 'number') return Number.isFinite(v) ? v : null
    const n = Number(String(v).replace(',', '.').trim())
    return Number.isFinite(n) ? n : null
}

/** Fecha de Excel (número de serie o texto) → AAAA-MM-DD. */
function fechaISO(v: string | number | null): string | null {
    // Números de serie entre 2000 y 2100 (una cédula en la columna de fecha no pasa)
    if (typeof v === 'number' && v > 36500 && v < 73000) {
        const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000)
        return d.toISOString().slice(0, 10)
    }
    if (typeof v === 'string') {
        const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(v)
        if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
        const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(v.trim())
        if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`
    }
    return null
}

interface Columnas {
    fecha: number
    cedula: number
    nombre: number
    entrada: number
    salida: number
    almuerzo: number
    horas: number
    extras: number[]
    operacion: number
    novedad: number
}

/** Posiciones de la matriz estándar (A…T) por si no se encuentran los títulos. */
const COLUMNAS_ESTANDAR: Columnas = {
    fecha: 1, cedula: 3, nombre: 4, entrada: 5, salida: 6, almuerzo: 7, horas: 8,
    extras: [9, 10, 11, 12, 13, 14, 15], operacion: 16, novedad: 19,
}

function detectarColumnas(celdas: Map<number, Celda>): Columnas | null {
    const t = new Map<string, number>()
    for (const [c, celda] of celdas) {
        const k = normalizarTitulo(celda.valor)
        if (k && !t.has(k)) t.set(k, c)
    }
    // Solo es matriz si tiene CEDULA, NOMBRE y la columna de horas o los códigos de extras
    // (así se ignoran hojas como VACACIONES, DESTAJO o RUTA que también tienen cédula).
    if (!t.has('CEDULA') || !t.has('NOMBRE')) return null
    if (!t.has('HORAS TOTALES') && !CODIGOS.some((c) => t.has(c))) return null
    const buscar = (...nombres: string[]) => {
        for (const n of nombres) if (t.has(n)) return t.get(n)!
        return 0
    }
    const c: Columnas = {
        fecha: buscar('FECHA'),
        cedula: buscar('CEDULA'),
        nombre: buscar('NOMBRE'),
        entrada: buscar('IN', 'ENTRADA'),
        salida: buscar('OUT', 'SALIDA'),
        almuerzo: buscar('ALMUERZO'),
        horas: buscar('HORAS TOTALES', 'HORAS'),
        extras: CODIGOS.map((cod) => buscar(cod)),
        operacion: buscar('OPERACION'),
        novedad: buscar('NOVEDAD'),
    }
    // Lo que no se encontró por título se toma de la posición estándar
    for (const k of Object.keys(c) as (keyof Columnas)[]) {
        if (k === 'extras') c.extras = c.extras.map((x, i) => x || COLUMNAS_ESTANDAR.extras[i])
        else if (!c[k]) (c[k] as number) = COLUMNAS_ESTANDAR[k] as number
    }
    return c
}

interface FlujoZip {
    on(evento: 'data', fn: (trozo: Uint8Array) => void): FlujoZip
    on(evento: 'end', fn: () => void): FlujoZip
    on(evento: 'error', fn: (err: Error) => void): FlujoZip
    pause(): FlujoZip
    resume(): FlujoZip
}

/**
 * Recorre las filas de una hoja leyendo el XML por partes (hay matrices con más de
 * un millón de filas vacías o dañadas que no caben en memoria de una sola vez).
 * `alLeer` devuelve false para dejar de leer la hoja.
 */
function recorrerHoja(
    archivo: JSZip.JSZipObject,
    compartidas: string[],
    alLeer: (fila: { numero: number; celdas: Map<number, Celda> }) => boolean,
): Promise<void> {
    return new Promise((resolve, reject) => {
        const decoder = new TextDecoder('utf-8')
        let pendiente = ''
        let terminado = false
        const procesar = (texto: string) => {
            for (const fila of filasDeHoja(texto, compartidas)) {
                if (!alLeer(fila)) return false
            }
            return true
        }
        const terminar = () => {
            if (terminado) return
            terminado = true
            resolve()
        }
        // internalStream existe en JSZip 3 aunque sus tipos no lo declaran
        const flujo = (archivo as unknown as { internalStream(tipo: 'uint8array'): FlujoZip }).internalStream('uint8array')
        flujo
            .on('data', (trozo: Uint8Array) => {
                if (terminado) return
                pendiente += decoder.decode(trozo, { stream: true })
                const corte = pendiente.lastIndexOf('</row>')
                if (corte < 0) return
                const completo = pendiente.slice(0, corte + 6)
                pendiente = pendiente.slice(corte + 6)
                if (!procesar(completo)) {
                    flujo.pause()
                    terminar()
                }
            })
            .on('end', () => {
                if (!terminado) procesar(pendiente + decoder.decode())
                terminar()
            })
            .on('error', (err: Error) => {
                if (!terminado) {
                    terminado = true
                    reject(err)
                }
            })
            .resume()
    })
}

function ddmm(iso: string) {
    return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
}

/** Lee todas las hojas de la matriz que tengan la fila de títulos (CEDULA, NOMBRE…). */
export async function leerMatriz(datos: ArrayBuffer | Uint8Array): Promise<LecturaMatriz> {
    let zip: JSZip
    try {
        zip = await JSZip.loadAsync(datos)
    } catch {
        throw new Error('El archivo no es un Excel (.xlsx) válido.')
    }

    const leer = async (ruta: string) => (await zip.file(ruta)?.async('string')) ?? null
    const libro = await leer('xl/workbook.xml')
    const rels = await leer('xl/_rels/workbook.xml.rels')
    if (!libro || !rels) throw new Error('El archivo no es un Excel (.xlsx) válido.')

    const destinos = new Map<string, string>()
    for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
        const id = /\bId="([^"]+)"/.exec(m[1])?.[1]
        const target = /\bTarget="([^"]+)"/.exec(m[1])?.[1]
        if (id && target) destinos.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`)
    }

    const compartidasXml = await leer('xl/sharedStrings.xml')
    const compartidas: string[] = []
    if (compartidasXml) for (const m of compartidasXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) compartidas.push(textoDe(m[1]))

    const filas: FilaMatriz[] = []
    const hojas: string[] = []
    const avisos: string[] = []
    const recalculadas: string[] = []

    for (const m of libro.matchAll(/<sheet\b([^>]*)\/?>/g)) {
        const nombreHoja = decodificar(/\bname="([^"]*)"/.exec(m[1])?.[1] ?? '')
        const rid = /\br:id="([^"]+)"/.exec(m[1])?.[1] ?? /\bid="([^"]+)"/.exec(m[1])?.[1]
        const ruta = rid ? destinos.get(rid) : undefined
        if (!ruta) continue
        const archivoHoja = zip.file(ruta)
        if (!archivoHoja) continue

        let cols: Columnas | null = null
        let usadas = 0
        let leidas = 0
        let vaciasSeguidas = 0
        await recorrerHoja(archivoHoja, compartidas, ({ numero: n, celdas }) => {
            leidas++
            if (!cols) {
                cols = detectarColumnas(celdas)
                // Si en las primeras 30 filas no está la fila de títulos, la hoja no es una matriz
                return !!cols || leidas < 30
            }
            const val = (c: number) => celdas.get(c)?.valor ?? null
            const digitos = String(val(cols.cedula) ?? '').replace(/\D/g, '')
            if (!digitos) {
                // Muchas filas seguidas sin cédula: se acabó la matriz (el resto es formato vacío)
                return ++vaciasSeguidas < 3000
            }
            vaciasSeguidas = 0
            const fecha = fechaISO(val(cols.fecha))
            const nombre = String(val(cols.nombre) ?? '').replace(/\s+/g, ' ').trim()
            const donde = `${nombreHoja} fila ${n}`
            if (!fecha) {
                avisos.push(`${donde}: ${nombre || digitos} sin fecha válida (no se tuvo en cuenta).`)
                return true
            }

            const operacion = normalizarOperacion(val(cols.operacion) as string | null)
            let horas = numero(val(cols.horas))
            if (horas === null) {
                avisos.push(`${donde}: ${nombre}, horas = "${val(cols.horas)}" (se tomó 0).`)
                horas = 0
            }
            // Horas en 0 (o fórmula sin resultado) con entrada y salida: se calculan como en la matriz
            const e = numero(val(cols.entrada))
            const s = numero(val(cols.salida))
            const a = numero(val(cols.almuerzo)) ?? 0
            const sinResultado = celdas.get(cols.horas)?.formulaSinValor ?? false
            if ((horas === 0 || sinResultado) && e !== null && s !== null && e !== s) {
                const calculo = (e > s ? 24 - e + s : s - e) - a
                if (calculo > 0) {
                    if (!sinResultado) recalculadas.push(`${donde}: ${ddmm(fecha)} ${nombre} ${e}-${s} = ${calculo} h`)
                    horas = calculo
                }
            }

            const extras = cols.extras.map((c) => {
                const x = numero(val(c))
                if (x === null) {
                    avisos.push(`${donde}: ${nombre}, valor "${val(c)}" en extras/recargos (se tomó 0).`)
                    return 0
                }
                return x
            }) as ExtrasRecargos

            if (operacion === SIN_OPERACION) avisos.push(`${donde}: ${nombre} sin operación el ${ddmm(fecha)} (${horas} h).`)

            filas.push({
                fecha,
                cedula: Number(digitos),
                nombre,
                operacion,
                horas,
                extras,
                novedad: String(val(cols.novedad) ?? '').trim(),
                hojaOrigen: nombreHoja,
            })
            usadas++
            return true
        })
        if (usadas > 0) hojas.push(nombreHoja)
    }

    if (filas.length === 0) {
        throw new Error('No se encontraron filas de colaboradores. Revisa que la matriz tenga la fila de títulos (CEDULA, NOMBRE, HORAS TOTALES…).')
    }
    return { filas, hojas, avisos, recalculadas }
}

/**
 * Lee varias matrices (p. ej. el archivo de la 1Q y el de la 2Q) y las une.
 * Si dos hojas traen el mismo colaborador el mismo día (una hoja revisada y la
 * original), se usa la última leída y se avisa.
 */
export async function leerMatrices(archivos: { nombre: string; datos: ArrayBuffer | Uint8Array }[]): Promise<LecturaMatriz> {
    type Origen = { hoja: string; filas: FilaMatriz[]; avisos: string[]; recalculadas: string[] }
    const origenes: Origen[] = []
    for (const a of archivos) {
        let l: LecturaMatriz
        try {
            l = await leerMatriz(a.datos)
        } catch (err) {
            throw new Error(`${a.nombre}: ${err instanceof Error ? err.message : 'no se pudo leer.'}`)
        }
        const prefijo = archivos.length > 1 ? `${a.nombre} › ` : ''
        for (const h of l.hojas) {
            const deLaHoja = (t: string) => t.startsWith(`${h} fila `)
            origenes.push({
                hoja: `${prefijo}${h}`,
                filas: l.filas.filter((f) => f.hojaOrigen === h),
                avisos: l.avisos.filter(deLaHoja).map((t) => prefijo + t),
                recalculadas: l.recalculadas.filter(deLaHoja).map((t) => prefijo + t),
            })
        }
    }

    // Hojas que se pisan (mismo colaborador y día, p. ej. la matriz y su revisión): manda la última
    const usadas: Origen[] = []
    const descartes: string[] = []
    for (let i = origenes.length - 1; i >= 0; i--) {
        const o = origenes[i]
        const claves = new Set(o.filas.map((f) => `${f.fecha}|${f.cedula}`))
        const pisada = usadas.find((u) => u.filas.some((f) => claves.has(`${f.fecha}|${f.cedula}`)))
        if (pisada) {
            descartes.unshift(`La hoja "${o.hoja}" repite días de la hoja "${pisada.hoja}": se usó solo "${pisada.hoja}".`)
            continue
        }
        usadas.unshift(o)
    }
    return {
        filas: usadas.flatMap((o) => o.filas),
        hojas: usadas.map((o) => o.hoja),
        avisos: [...descartes, ...usadas.flatMap((o) => o.avisos)],
        recalculadas: usadas.flatMap((o) => o.recalculadas),
    }
}
