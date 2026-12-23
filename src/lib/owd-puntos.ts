// OWD unificadas: una sola observación cubre lo operativo y lo de seguridad, así
// que la misma plantilla vale como evidencia en varios puntos del manual.
//
// `owd_templates.pregunta_id` es UNIQUE y ata la plantilla a un solo punto (el
// principal); acá van los puntos adicionales. Las plantillas de seguridad que
// ya existían no se borran: quedan como "otras" del punto, con su historial.
// Los ids son de Pampeana; donde la plantilla no existe, no cambia nada.

export interface OwdPuntoExtra {
  preguntaId: string
  pilar: string
  /** `pilar_codigo` del feed de actividad / evidencias. */
  pilarCodigo: string
  numero: string
}

const seguridad = (numero: string, preguntaId: string): OwdPuntoExtra => ({
  preguntaId,
  pilar: "Seguridad",
  pilarCodigo: "seguridad",
  numero,
})

const PUNTOS_EXTRA: Record<string, OwdPuntoExtra[]> = {
  // Carga y descarga (Almacén 5.1)
  "b400b7be-5a03-4ddd-8b91-4869a4fdfd52": [
    seguridad("3.2", "84531850-06b6-41df-a949-5c92cf17e613"),
    seguridad("3.6", "6efe32d5-4b8c-493d-ae6b-7175166299c4"),
  ],
  // Autoelevador y reposición (Almacén 4.2)
  "acdc58ad-4446-4c56-82a4-3456f9c24af9": [
    seguridad("3.3", "26d1ffb7-1d7f-4c95-948c-c75d31f38b90"),
    seguridad("3.5", "0c62ce27-fdd8-4d84-b687-aa200fa896e2"),
  ],
}

export function puntosExtraDe(templateId: string): OwdPuntoExtra[] {
  return PUNTOS_EXTRA[templateId] ?? []
}

/** Plantilla unificada que cubre este punto como adicional, o null. */
export function templateUnificadaDe(preguntaId: string): string | null {
  for (const [templateId, puntos] of Object.entries(PUNTOS_EXTRA)) {
    if (puntos.some((p) => p.preguntaId === preguntaId)) return templateId
  }
  return null
}

/** "Seguridad 3.2 y 3.6", o "" si la plantilla vale para un solo punto. */
export function textoPuntosExtra(templateId: string): string {
  const puntos = puntosExtraDe(templateId)
  if (puntos.length === 0) return ""
  return `${puntos[0].pilar} ${puntos.map((p) => p.numero).join(" y ")}`
}
