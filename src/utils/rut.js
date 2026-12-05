// Utilidades de RUT chileno (validación con dígito verificador, módulo 11)

const limpiarRut = (rut) => String(rut || '').replace(/[^0-9kK]/g, '').toUpperCase()

const calcularDV = (cuerpo) => {
  let suma = 0
  let multiplo = 2
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * multiplo
    multiplo = multiplo === 7 ? 2 : multiplo + 1
  }
  const resto = 11 - (suma % 11)
  if (resto === 11) return '0'
  if (resto === 10) return 'K'
  return String(resto)
}

// true si el RUT tiene formato y dígito verificador correctos
const rutValido = (rut) => {
  const limpio = limpiarRut(rut)
  if (limpio.length < 2) return false
  const cuerpo = limpio.slice(0, -1)
  const dv = limpio.slice(-1)
  if (!/^\d+$/.test(cuerpo)) return false
  return calcularDV(cuerpo) === dv
}

// Formato que pide el SII: sin puntos, con guion. Ej: 76123456-K
const formatoSII = (rut) => {
  const limpio = limpiarRut(rut)
  return `${limpio.slice(0, -1)}-${limpio.slice(-1)}`
}

// RUT genérico que el SII usa para boletas a consumidor final
const RUT_CONSUMIDOR_FINAL = '66666666-6'

module.exports = { rutValido, formatoSII, calcularDV, RUT_CONSUMIDOR_FINAL }
