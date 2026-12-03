const express = require('express')
const router = express.Router()
const { crearVenta, getVentas, getVenta, getReporte, getDashboard } = require('../controllers/ventasController')
const { verificarToken, verificarRol } = require('../middlewares/auth')

router.get('/dashboard', verificarToken, verificarRol('administrador'), getDashboard)
router.get('/reporte', verificarToken, verificarRol('administrador'), getReporte)
router.get('/', verificarToken, verificarRol('administrador'), getVentas)
router.get('/:id', verificarToken, verificarRol('administrador', 'cajero'), getVenta)
router.post('/', verificarToken, verificarRol('administrador', 'cajero'), crearVenta)

module.exports = router