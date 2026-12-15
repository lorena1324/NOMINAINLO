import { toColombiaTime } from '@/lib/calculoHoras'
import { construirMallaAsistencia } from '@/lib/asistenciaDatos'
import { normalizarOperacion, novedadDescuenta, SIN_OPERACION, type FilaMatriz } from './informe'

// ════════════════════════════════════════════════════════════════════
// Filas de matriz a partir de las marcaciones de la app.
// Usa las mismas reglas del reporte de nómina (/api/reportes/nomina):
//  - Solo las jornadas cerradas suman horas.
//  - Horas = hora de salida − hora de entrada (horas enteras) − almuerzo.
//  - Extras y recargos: minutos de la jornada redondeados a la hora.
// ════════════════════════════════════════════════════════════════════

type Cliente = Parameters<typeof construirMallaAsistencia>[0]

function horasRedondeadas(min: number | null | undefined): number {
    if (!min || min <= 0) return 0
    return min % 60 >= 30 ? Math.floor(min / 60) + 1 : Math.floor(min / 60)
}

const horaEntera = (iso: string) => toColombiaTime(new Date(iso)).getUTCHours()

export async function filasMatrizDesdeApp(
    supabase: Cliente,
    opciones: { start: string; end: string; operaciones: string[] },
): Promise<FilaMatriz[]> {
    const malla = await construirMallaAsistencia(supabase, {
        start: opciones.start,
        end: opciones.end,
        operaciones: opciones.operaciones,
    })

    // ─── Operación de los días sin marcación ───────────────────────
    // Quien timbra siempre queda con la operación de la tablet (cada equipo y usuario
    // está asignado a una operación). Para los días sin marcación (novedad, descanso,
    // ausencia) se usa: la operación de su ficha; si no tiene, la operación donde más
    // timbró en el periodo; y si no timbró en el periodo, la de su última marcación.
    const conteoOps = new Map<string, Map<string, number>>()
    for (const f of malla.filas) {
        if (!f.jornada?.operacion) continue
        const m = conteoOps.get(f.colaborador.id) ?? new Map<string, number>()
        m.set(f.jornada.operacion, (m.get(f.jornada.operacion) ?? 0) + 1)
        conteoOps.set(f.colaborador.id, m)
    }
    const opPrincipal = new Map<string, string>()
    for (const [id, m] of conteoOps) opPrincipal.set(id, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0])

    const sinOperacion = [
        ...new Set(
            malla.filas
                .filter((f) => !f.jornada && !f.colaborador.operacion && !opPrincipal.has(f.colaborador.id))
                .map((f) => f.colaborador.id),
        ),
    ]
    for (let i = 0; i < sinOperacion.length; i += 200) {
        const { data } = await supabase
            .from('jornadas')
            .select('empleado_id, operacion, entrada')
            .in('empleado_id', sinOperacion.slice(i, i + 200))
            .order('entrada', { ascending: false })
        for (const j of (data ?? []) as { empleado_id: string; operacion: string | null }[]) {
            if (j.operacion && !opPrincipal.has(j.empleado_id)) opPrincipal.set(j.empleado_id, j.operacion)
        }
    }

    const operacionDelDia = (f: (typeof malla.filas)[number]): string | null =>
        f.jornada?.operacion || f.colaborador.operacion || opPrincipal.get(f.colaborador.id) || null

    const filas: FilaMatriz[] = []
    for (const f of malla.filas) {
        const operacionDia = operacionDelDia(f)
        // Nunca timbró y su ficha no tiene operación: no hace parte del informe
        if (!operacionDia) continue
        const j = f.jornada
        const liquidada = !!j && (j.estado === 'CERRADO' || j.estado === 'CERRADO_MANUAL') && !!j.salida

        let horas = 0
        if (liquidada) {
            const entrada = horaEntera(j!.entrada)
            const salida = horaEntera(j!.salida!)
            const bruto = salida >= entrada ? salida - entrada : 24 - entrada + salida
            horas = Math.max(0, bruto - horasRedondeadas(j!.minutos_almuerzo_descontados))
        }

        // Una sola fila por día: si alguna novedad descuenta (ausentismo, licencia no remunerada), esa manda
        const novedad =
            f.novedades.find((n) => novedadDescuenta(n.tipo))?.tipo ?? f.novedades[0]?.tipo ?? ''

        filas.push({
            fecha: f.fecha,
            cedula: Number(String(f.colaborador.id).replace(/\D/g, '')) || 0,
            nombre: f.colaborador.nombre,
            operacion: normalizarOperacion(operacionDia),
            horas,
            extras: liquidada
                ? [
                      horasRedondeadas(j!.minutos_extras_ordinarias),
                      horasRedondeadas(j!.minutos_extras_nocturnas),
                      horasRedondeadas(j!.minutos_extras_dominical_festivo),
                      horasRedondeadas(j!.minutos_extras_nocturna_dominical_festivo),
                      horasRedondeadas(j!.minutos_nocturnas),
                      horasRedondeadas(j!.minutos_domingos_festivos_nocturnos),
                      horasRedondeadas((j!.minutos_festivos ?? 0) + (j!.minutos_domingos ?? 0)),
                  ]
                : [0, 0, 0, 0, 0, 0, 0],
            novedad,
        })
    }
    return filas.filter((f) => f.cedula > 0 && f.operacion !== SIN_OPERACION)
}
