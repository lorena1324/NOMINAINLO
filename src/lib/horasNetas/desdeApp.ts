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

    const filas: FilaMatriz[] = []
    for (const f of malla.filas) {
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
            operacion: normalizarOperacion(f.operacion),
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
    // Colaboradores sin operación en su ficha (importados que aún no marcan) solo
    // aparecen si tienen horas o novedades: si no, no aportan nada al informe.
    return filas.filter(
        (f) => f.cedula > 0 && !(f.operacion === SIN_OPERACION && f.horas === 0 && !f.novedad),
    )
}
