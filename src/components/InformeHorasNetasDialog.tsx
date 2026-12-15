'use client'

import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from '@/components/ui/dialog'
import { FileSpreadsheet, Download, Upload, Loader2, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import type { ResumenPeriodo } from '@/lib/horasNetas/informe'

const MESES = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]

function descargar(datos: BlobPart, nombre: string) {
    const blob = new Blob([datos], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = nombre
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
}

const n1 = (x: number) => x.toLocaleString('es-CO', { maximumFractionDigits: 1 })

interface ResultadoMatriz {
    archivo: string
    hojas: string[]
    resumen: { etiqueta: string; datos: ResumenPeriodo }[]
    avisos: string[]
    recalculadas: string[]
}

/**
 * Informe de horas netas (formato del Excel de septiembre):
 *  1. Exportar con las marcaciones y novedades de la app.
 *  2. Generar desde la matriz que llenan las operaciones (se lee en el navegador).
 */
export function InformeHorasNetasDialog({ operaciones = [] }: { operaciones?: string[] }) {
    const hoy = new Date()
    // Por defecto, el mes anterior si vamos en la primera quincena
    const base = hoy.getDate() <= 15 ? new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1) : hoy
    const [mes, setMes] = useState(String(base.getMonth() + 1).padStart(2, '0'))
    const [anio, setAnio] = useState(String(base.getFullYear()))
    const [quincena, setQuincena] = useState<'' | '1' | '2'>('')
    const [exportando, setExportando] = useState(false)
    const [procesando, setProcesando] = useState(false)
    const [resultado, setResultado] = useState<ResultadoMatriz | null>(null)
    const archivoRef = useRef<HTMLInputElement>(null)

    const anios = [hoy.getFullYear() - 1, hoy.getFullYear()]

    async function exportarDesdeApp() {
        setExportando(true)
        try {
            const params = new URLSearchParams({ mes: `${anio}-${mes}` })
            if (quincena) params.set('quincena', quincena)
            if (operaciones.length > 0) params.set('op', operaciones.join(','))
            const res = await fetch(`/api/reportes/horas-netas?${params}`)
            if (!res.ok) {
                const cuerpo = await res.json().catch(() => null)
                throw new Error(cuerpo?.error ?? `No se pudo generar el informe (código ${res.status}).`)
            }
            const nombre = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'horas_netas.xlsx'
            descargar(await res.arrayBuffer(), nombre)
            toast.success('Informe descargado.')
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'No se pudo generar el informe.')
        } finally {
            setExportando(false)
        }
    }

    async function generarDesdeMatriz(archivos: File[]) {
        setProcesando(true)
        setResultado(null)
        try {
            // Se cargan solo al usarlos: no pesan en el resto del panel
            const [{ leerMatrices }, { generarInformeHorasNetas }] = await Promise.all([
                import('@/lib/horasNetas/matriz'),
                import('@/lib/horasNetas/informe'),
            ])
            const lectura = await leerMatrices(
                await Promise.all(archivos.map(async (a) => ({ nombre: a.name, datos: await a.arrayBuffer() }))),
            )
            const informe = await generarInformeHorasNetas(lectura.filas)
            descargar(informe.buffer, informe.nombreArchivo)
            setResultado({
                archivo: informe.nombreArchivo,
                hojas: lectura.hojas,
                resumen: informe.resumen,
                avisos: lectura.avisos,
                recalculadas: lectura.recalculadas,
            })
            toast.success('Informe generado desde la matriz.')
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'No se pudo leer la matriz.')
        } finally {
            setProcesando(false)
            if (archivoRef.current) archivoRef.current.value = ''
        }
    }

    const selectCls = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'

    return (
        <Dialog onOpenChange={(abierto) => !abierto && setResultado(null)}>
            <DialogTrigger asChild>
                <Button variant="outline" className="h-10 gap-1.5 border-indigo-300 text-indigo-700 hover:bg-indigo-50">
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Horas netas</span>
                </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Informe de horas netas</DialogTitle>
                    <DialogDescription>
                        Horas totales, ausentismos, horas netas, extras y recargos por operación y por persona.
                        Se descuentan las horas de los días con AUSENTISMO o LIC. NO REMUNERADA.
                    </DialogDescription>
                </DialogHeader>

                {/* 1. Con los datos de la app */}
                <section className="space-y-3 rounded-lg border p-3">
                    <h3 className="text-sm font-semibold">1. Exportar informe con los datos de la app</h3>
                    <div className="grid grid-cols-3 gap-2">
                        <div className="space-y-1">
                            <Label htmlFor="hn-mes">Mes</Label>
                            <select id="hn-mes" className={selectCls} value={mes} onChange={(e) => setMes(e.target.value)}>
                                {MESES.map((m, i) => (
                                    <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>
                                ))}
                            </select>
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="hn-anio">Año</Label>
                            <select id="hn-anio" className={selectCls} value={anio} onChange={(e) => setAnio(e.target.value)}>
                                {anios.map((a) => <option key={a} value={a}>{a}</option>)}
                            </select>
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="hn-q">Periodo</Label>
                            <select id="hn-q" className={selectCls} value={quincena} onChange={(e) => setQuincena(e.target.value as '' | '1' | '2')}>
                                <option value="">Mes completo</option>
                                <option value="1">1ª quincena</option>
                                <option value="2">2ª quincena</option>
                            </select>
                        </div>
                    </div>
                    <p className="text-xs text-slate-500">
                        {operaciones.length > 0
                            ? `Solo las operaciones seleccionadas en el filtro (${operaciones.length}).`
                            : 'Todas las operaciones.'}{' '}
                        Usa las jornadas cerradas y las novedades registradas en la app.
                    </p>
                    <Button onClick={exportarDesdeApp} disabled={exportando} className="w-full gap-2">
                        {exportando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                        {exportando ? 'Generando…' : 'Exportar informe'}
                    </Button>
                </section>

                {/* 2. Desde la matriz */}
                <section className="space-y-3 rounded-lg border p-3">
                    <h3 className="text-sm font-semibold">2. Generar informe desde la matriz</h3>
                    <p className="text-xs text-slate-500">
                        Adjunta la matriz en Excel (.xlsx): un archivo con las dos quincenas, o el de la 1Q y el
                        de la 2Q juntos. Si un archivo trae la matriz y una hoja revisada (p. ej. «RV …») con los
                        mismos días, se usa la última hoja. Se procesa en este equipo; no se sube al sistema.
                    </p>
                    <input
                        ref={archivoRef}
                        type="file"
                        multiple
                        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        className="hidden"
                        onChange={(e) => {
                            const lista = Array.from(e.target.files ?? [])
                            if (lista.length > 0) generarDesdeMatriz(lista)
                        }}
                    />
                    <Button
                        variant="outline"
                        onClick={() => archivoRef.current?.click()}
                        disabled={procesando}
                        className="w-full gap-2"
                    >
                        {procesando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                        {procesando ? 'Leyendo la matriz…' : 'Adjuntar matriz (una o varias) y descargar informe'}
                    </Button>

                    {resultado && (
                        <div className="space-y-2 text-xs">
                            <p className="text-emerald-700 font-medium">
                                Descargado: {resultado.archivo} (hojas leídas: {resultado.hojas.join(', ')})
                            </p>
                            <table className="w-full border text-right">
                                <thead className="bg-slate-50">
                                    <tr>
                                        <th className="p-1 text-left">Periodo</th>
                                        <th className="p-1">Personas</th>
                                        <th className="p-1">Horas</th>
                                        <th className="p-1">Netas</th>
                                        <th className="p-1">Extras</th>
                                        <th className="p-1">Recargos</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {resultado.resumen.map((r) => (
                                        <tr key={r.etiqueta} className="border-t">
                                            <td className="p-1 text-left">{r.etiqueta}</td>
                                            <td className="p-1">{r.datos.personas}</td>
                                            <td className="p-1">{n1(r.datos.horas)}</td>
                                            <td className="p-1">{n1(r.datos.netas)}</td>
                                            <td className="p-1">{n1(r.datos.extras)}</td>
                                            <td className="p-1">{n1(r.datos.recargos)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                            {resultado.recalculadas.length > 0 && (
                                <details className="rounded border border-amber-200 bg-amber-50 p-2">
                                    <summary className="cursor-pointer font-medium text-amber-800">
                                        {resultado.recalculadas.length} filas tenían entrada y salida pero 0 horas: se calcularon
                                    </summary>
                                    <ul className="mt-1 list-disc pl-4 text-amber-900">
                                        {resultado.recalculadas.map((t) => <li key={t}>{t}</li>)}
                                    </ul>
                                </details>
                            )}
                            {resultado.avisos.length > 0 && (
                                <div className="rounded border border-red-200 bg-red-50 p-2 text-red-800">
                                    <p className="flex items-center gap-1 font-medium">
                                        <AlertTriangle className="h-3.5 w-3.5" /> Revisa en la matriz:
                                    </p>
                                    <ul className="mt-1 list-disc pl-4">
                                        {resultado.avisos.map((t) => <li key={t}>{t}</li>)}
                                    </ul>
                                </div>
                            )}
                        </div>
                    )}
                </section>
            </DialogContent>
        </Dialog>
    )
}
