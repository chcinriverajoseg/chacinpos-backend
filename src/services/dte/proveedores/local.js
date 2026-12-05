// Proveedor "local": modo de prueba. Genera el XML y lo guarda, pero NO lo envía al SII
// ni lo firma. Es lo que ChacinPOS hacía hasta ahora.

const xml = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;')

// Convierte el objeto del documento en XML (sin firma ni timbre)
const aXML = (nodo, sangria = '  ') => Object.entries(nodo).map(([clave, valor]) => {
  if (Array.isArray(valor)) return valor.map(v => `${sangria}<${clave}>\n${aXML(v, sangria + '  ')}\n${sangria}</${clave}>`).join('\n')
  if (valor && typeof valor === 'object') return `${sangria}<${clave}>\n${aXML(valor, sangria + '  ')}\n${sangria}</${clave}>`
  return `${sangria}<${clave}>${xml(valor)}</${clave}>`
}).join('\n')

module.exports = {
  nombre: 'local',
  descripcion: 'Modo de prueba: genera el XML pero no lo envía al SII',
  configurado: () => true,
  envia_al_sii: false,

  async emitir(documento) {
    const { TipoDTE, Folio } = documento.Encabezado.IdDoc
    const cuerpo = aXML({ Encabezado: documento.Encabezado, Detalle: documento.Detalle }, '    ')
    const xmlDoc = `<?xml version="1.0" encoding="ISO-8859-1"?>\n<DTE version="1.0">\n  <Documento ID="DTE-${TipoDTE}-${Folio}">\n${cuerpo}\n  </Documento>\n</DTE>`
    return {
      estado: 'generado',            // nunca llega al SII
      xml: xmlDoc,
      track_id: null,
      pdf_url: null,
      mensaje: 'Modo de prueba: documento generado, sin envío al SII',
    }
  },

  async consultarEstado() {
    return { estado: 'generado', mensaje: 'Modo de prueba: no hay envío que consultar' }
  },
}
