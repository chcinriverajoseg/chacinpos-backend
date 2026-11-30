// Carga datos de DEMOSTRACIÓN (3 usuarios y 8 productos).
// ⚠️ BORRA todos los usuarios y productos de la base a la que apunta DATABASE_URL.
//
// Por seguridad no hace nada a menos que lo ejecutes así:
//   node src/seed.js --borrar-todo
// y además se niega si la base ya tiene ventas registradas (datos reales).
require('dotenv').config()
const crypto = require('crypto')
const bcrypt = require('bcryptjs')
const pool = require('./config/db')

const claveAleatoria = () => crypto.randomBytes(6).toString('base64url')

async function seed() {
  if (!process.argv.includes('--borrar-todo')) {
    console.log('⛔ Este script BORRA usuarios y productos.')
    console.log('   Si de verdad quieres cargar los datos de demo, ejecuta:')
    console.log('   node src/seed.js --borrar-todo')
    process.exit(1)
  }

  try {
    const ventas = await pool.query('SELECT COUNT(*)::int AS n FROM ventas')
    if (ventas.rows[0].n > 0) {
      console.log(`⛔ La base tiene ${ventas.rows[0].n} ventas registradas. Parece una base real: no se borró nada.`)
      process.exit(1)
    }

    const usuarios = [
      ['Jose Chacin',  'admin@chacinpos.cl',  'administrador'],
      ['Ana Martinez', 'cajera@chacinpos.cl', 'cajero'],
      ['Luis Perez',   'bodega@chacinpos.cl', 'bodega'],
    ]

    await pool.query('DELETE FROM usuarios')
    console.log('Usuarios creados (guarda estas claves, no se vuelven a mostrar):')
    for (const [nombre, email, rol] of usuarios) {
      const clave = claveAleatoria()
      const hash = await bcrypt.hash(clave, 10)
      await pool.query('INSERT INTO usuarios (nombre, email, password, rol) VALUES ($1,$2,$3,$4)', [nombre, email, hash, rol])
      console.log(`  ${rol.padEnd(14)} ${email.padEnd(22)} ${clave}`)
    }

    await pool.query('DELETE FROM productos')
    await pool.query(`INSERT INTO productos (nombre, codigo, categoria, tipo, precio, costo, stock, stock_min, emoji) VALUES
      ('Pan amasado', '001', 'Panaderia', 'unidad', 150, 80, 120, 20, '🍞'),
      ('Leche 1L', '002', 'Lacteos', 'unidad', 990, 700, 48, 10, '🥛'),
      ('Pollo entero', '003', 'Carniceria', 'kilo', 3490, 2100, 12, 4, '🍗'),
      ('Arroz 1kg', '004', 'Abarrotes', 'unidad', 1290, 850, 55, 15, '🍚'),
      ('Coca-Cola 2L', '005', 'Bebidas', 'unidad', 1990, 1200, 24, 6, '🥤'),
      ('Queso gauda', '006', 'Lacteos', 'kilo', 8900, 6000, 3, 2, '🧀'),
      ('Tomate', '007', 'Verduras', 'peso', 1200, 700, 30, 5, '🍅'),
      ('Azucar 1kg', '008', 'Abarrotes', 'unidad', 1100, 700, 8, 10, '🍬')
    `)

    console.log('✅ Datos de demostración cargados')
    process.exit(0)
  } catch (err) {
    console.error('❌ Error:', err.message)
    process.exit(1)
  }
}

seed()
