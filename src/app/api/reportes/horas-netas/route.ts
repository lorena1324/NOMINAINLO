import { NextRequest, NextResponse } from 'next/server'
import { contextoReporte, respuestaExcel } from '@/lib/reportesAuth'
import { hoyColombiaISO } from '@/lib/asistencia'
import { filasMatrizDesdeApp } from '@/lib/horasNetas/desdeApp'
import { generarInformeHorasNetas } from '@/lib/horasNetas/informe'

export const dynamic = 'force-dynamic'
export const maxDuration = 26

// ════════════════════════════════════════════════════════════════════
// GET /api/reportes/horas-netas?mes=AAAA-MM[&quincena=1|2][&op=OP1,OP2]
//
// Informe de horas netas (mismo formato del Excel de septiembre) armado con
// las marcaciones y novedades de la app. Solo administradores.
// ════════════════════════════════════════════════════════════════════

export async function GET(request: NextRequest) {
    try {
        const ctx = await contextoReporte(request)
        if (!ctx.ok) return ctx.response
        if (ctx.profile.rol !== 'admin') {
            return NextResponse.json({ error: 'Solo el administrador puede exportar este informe.' }, { status: 403 })
        }

        const params = new URL(request.url).searchParams
        const mes = params.get('mes') ?? ''
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
            return NextResponse.json({ error: 'Falta el parámetro mes (AAAA-MM).' }, { status: 400 })
        }
        const quincena = params.get('quincena')
        const [anio, m] = mes.split('-').map(Number)
        const ultimo = new Date(anio, m, 0).getDate()
        let start = `${mes}-01`
        let end = `${mes}-${String(ultimo).padStart(2, '0')}`
        if (quincena === '1') end = `${mes}-15`
        if (quincena === '2') start = `${mes}-16`

        // No se cuentan días que aún no llegan
        const hoy = hoyColombiaISO()
        if (start > hoy) {
            return NextResponse.json({ error: 'Ese periodo todavía no ha empezado.' }, { status: 400 })
        }
        if (end > hoy) end = hoy

        const filas = await filasMatrizDesdeApp(ctx.supabase, { start, end, operaciones: ctx.operaciones })
        if (filas.length === 0) {
            return NextResponse.json({ error: 'No hay colaboradores con datos en ese periodo.' }, { status: 404 })
        }
        const informe = await generarInformeHorasNetas(filas)
        return respuestaExcel(Buffer.from(informe.buffer), informe.nombreArchivo)
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error interno'
        console.error('[API /reportes/horas-netas]', err)
        return NextResponse.json({ error: msg }, { status: 500 })
    }
}
