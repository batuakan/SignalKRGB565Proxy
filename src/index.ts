import { Application } from 'express'
import sharp from 'sharp'

import {
  Plugin,
  ServerAPI,
  ResourceProviderRegistry
} from '@signalk/server-api'

interface RGB565ProxyApp
  extends ServerAPI,
    ResourceProviderRegistry,
    Application {
  config: {
    ssl: boolean
    configPath: string
    version: string
    getExternalPort: () => number
  }
}

module.exports = (app: RGB565ProxyApp): Plugin => {
  const TILE_URL_TEMPLATE =
    '{urlbase}/signalk/chart-tiles/{provider}/{z}/{x}/{y}.png'

  const pluginId = 'signalk-rgb565-proxy'
  const sourceLabel = 'signalk-rgb565-proxy'

  let urlBase = ''
  // ******** REQUIRED PLUGIN DEFINITION *******
  const CONFIG_SCHEMA = {
    title: 'Signalk RGB565 Proxy Plugin Configuration',
    type: 'object',
    properties: {}
  }

  const CONFIG_UISCHEMA = {}

  const plugin: Plugin = {
    id: pluginId,
    name: sourceLabel,
    schema: () => CONFIG_SCHEMA,
    uiSchema: () => CONFIG_UISCHEMA,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    start: () => {
      return doStartup() // return required for tests
    },
    stop: () => {
      app.setPluginStatus('stopped')
    }
  }

  const doStartup = async () => {
    urlBase = `${app.config.ssl ? 'https' : 'http'}://localhost:${
      'getExternalPort' in app.config ? app.config.getExternalPort() : 3000
    }`
    app.debug(`**urlBase** ${urlBase}`)
    registerRoutes()
    app.setPluginStatus('Started')
  }

  const registerRoutes = () => {
    app.debug('** Registering API paths **')

    app.get('/rgb565/:provider/:z/:x/:y', async (req, res) => {
      const { provider, z, x, y } = req.params
      const byteOrder =
        req.query.order === 'big_endian' ? 'big_endian' : 'little_endian'
      const url = TILE_URL_TEMPLATE.replace('{urlbase}', urlBase)
        .replace('{provider}', provider)
        .replace('{z}', z)
        .replace('{x}', x)
        .replace('{y}', y)

      try {
        const response = await fetch(url)

        if (!response.ok) {
          res.sendStatus(404)
          return
        }

        const pngBuffer = Buffer.from(await response.arrayBuffer())

        // Decode PNG → raw RGB
        const { data, info } = await sharp(pngBuffer)
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true })

        if (info.channels !== 3) {
          throw new Error('Expected RGB')
        }

        const rgb565 = convertToRGB565(data, byteOrder)

        res.set('Content-Type', 'application/octet-stream')
        res.send(rgb565)
      } catch (e) {
        console.error(e)
        res.sendStatus(404)
      }
    })
  }

  return plugin
}

type ByteOrder = 'little_endian' | 'big_endian'

// RGB888 → RGB565 (little endian)
function convertToRGB565(rgb: Buffer, byteOrder: ByteOrder): Buffer {
  const pixelCount = rgb.length / 3
  const out = Buffer.alloc(pixelCount * 2)

  let o = 0

  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i]
    const g = rgb[i + 1]
    const b = rgb[i + 2]

    const val = ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3)

    if (byteOrder === 'little_endian') {
      out[o++] = val & 0xff
      out[o++] = val >> 8
    } else {
      out[o++] = val >> 8
      out[o++] = val & 0xff
    }
  }

  return out
}
