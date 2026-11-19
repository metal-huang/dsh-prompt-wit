/**
 * 生成浏览器端产物 client.js。
 *
 * 本插件的 client 无需打包：运行时只 `require('react')`，由 loader 交给插件一张冻结的
 * 模块表来解析，所以这里不做 inline。build 只做一件事——把可读源 `src/client.js`
 * 复制一份到产物路径，并在开头加一行 GENERATED 头，提醒"改源文件，别改产物"。
 */

import { readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 包目录：用 import.meta.url 定位，避免依赖 cwd。 */
const PACKAGE_DIR = dirname(fileURLToPath(import.meta.url))
/** 可读源文件。 */
const SOURCE = new URL('./src/client.js', import.meta.url)
/** 产物路径；argv[2] 让 gate 可重建到临时路径做比对。 */
const OUT = process.argv[2] ?? 'client.js'

const body = await readFile(SOURCE, 'utf8')
const artifact = `// GENERATED FILE — edit src/client.js and run \`npm run build\` instead.\n${body}`
const destination = isAbsolute(OUT) ? OUT : join(PACKAGE_DIR, OUT)
await writeFile(destination, artifact, 'utf8')
const { size } = await stat(destination)
console.log(`${OUT} written (${(Number(size) / 1024).toFixed(1)} KiB)`)
