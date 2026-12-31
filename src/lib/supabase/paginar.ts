/**
 * Trae TODAS las filas de una consulta. PostgREST corta cada respuesta en 1000
 * sin avisar (y `.limit()` no lo supera): un año entero de casi cualquier tabla
 * pasa ese tope y las sumas salían truncadas.
 *
 * `consulta` tiene que ordenar por algo estable (fecha + id) para que las
 * páginas no se pisen.
 */
export async function traerTodas<T>(
  consulta: (
    desde: number,
    hasta: number,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<T[]> {
  const PAGINA = 1000
  const out: T[] = []
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await consulta(desde, desde + PAGINA - 1)
    if (error) throw new Error(error.message)
    const lote = (data ?? []) as T[]
    out.push(...lote)
    if (lote.length < PAGINA) return out
  }
}
