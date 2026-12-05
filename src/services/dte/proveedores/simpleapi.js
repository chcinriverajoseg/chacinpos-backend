// Proveedor SimpleAPI (https://www.simpleapi.cl)
// PENDIENTE: completar cuando SimpleAPI confirme el formato de sus peticiones
// (cuántas consultas usa una boleta, cómo se envían el certificado y el CAF, y si guardan los XML).
// Mientras no esté configurado, ChacinPOS sigue en modo de prueba.

module.exports = {
  nombre: 'simpleapi',
  descripcion: 'SimpleAPI: genera, firma y envía al SII',
  envia_al_sii: true,
  configurado: () => Boolean(process.env.SIMPLEAPI_KEY),

  async emitir(/* documento, credenciales */) {
    throw new Error('La conexión con SimpleAPI todavía no está implementada')
  },

  async consultarEstado(/* track_id */) {
    throw new Error('La conexión con SimpleAPI todavía no está implementada')
  },
}
