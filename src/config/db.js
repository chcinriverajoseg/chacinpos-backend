const { Pool, types } = require('pg')

// PostgreSQL devuelve los NUMERIC como texto ("54.000").
// En pantalla eso se lee como "cincuenta y cuatro mil", así que los convertimos a número.
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)))
require('dotenv').config()

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
})

pool.on('connect', () => {
  console.log('✅ Conectado a PostgreSQL - Supabase')
})

pool.on('error', (err) => {
  console.error('❌ Error en PostgreSQL:', err.message)
})

module.exports = pool