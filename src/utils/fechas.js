// Fechas en hora de Chile.
// La base de datos (Supabase) trabaja en UTC: sin esto, las ventas
// después de las 21:00 aparecen como del día siguiente.
const TZ = 'America/Santiago'

// Fecha de hoy en Chile, formato YYYY-MM-DD
const hoyChile = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date())

// Convierte una columna de fecha a hora de Chile dentro de SQL
const local = (col) => `timezone('${TZ}', ${col}::timestamptz)`

// "Ahora" en hora de Chile dentro de SQL
const AHORA = `timezone('${TZ}', now())`

module.exports = { TZ, hoyChile, local, AHORA }
