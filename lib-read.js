/* ============================================================
 * lib-read.js  — 纯 JS 表格读取引擎（零第三方依赖）
 * 支持 .xls(BIFF8/OLE2)、.xlsx、XML Spreadsheet 2003、HTML 伪 xls、csv/tsv
 * 输出 {sheets:[{name, rows:[[cell..]]}]}，cell = string|number|null
 * ============================================================ */
;(function (root) {
	"use strict"
	function u8of(x) {
		return x instanceof Uint8Array ? x : new Uint8Array(x)
	}
	function decodeText(buf) {
		var b = u8of(buf)
		if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder("utf-8").decode(b.subarray(3))
		if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b.subarray(2))
		if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b.subarray(2))
		var s = null
		try {
			s = new TextDecoder("utf-8", { fatal: true }).decode(b)
		} catch (e) {
			s = null
		}
		if (s !== null) return s
		var encs = ["gbk", "gb18030", "big5"]
		for (var i = 0; i < encs.length; i++) {
			try {
				var t = new TextDecoder(encs[i]).decode(b)
				if (t && t.indexOf("\ufffd") < 0) return t
			} catch (e2) {}
		}
		try {
			return new TextDecoder("gb18030").decode(b)
		} catch (e3) {}
		return new TextDecoder("utf-8").decode(b)
	}
	function utf16le(b, p, n) {
		var o = ""
		for (var i = 0; i < n; i++) o += String.fromCharCode(b[p + i * 2] | (b[p + i * 2 + 1] << 8))
		return o
	}
	function latin(b, p, n) {
		var o = ""
		for (var i = 0; i < n; i++) o += String.fromCharCode(b[p + i])
		return o
	}
	function bytesToStr(b, p, n) {
		var sub = b.subarray(p, p + n),
			high = false
		for (var i = 0; i < sub.length; i++)
			if (sub[i] > 0x7f) {
				high = true
				break
			}
		if (!high) return latin(b, p, n)
		try {
			return new TextDecoder("gb18030").decode(sub)
		} catch (e) {
			return latin(b, p, n)
		}
	}

	/* ---------- OLE2 / CFB ---------- */
	function readCFB(u8) {
		var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
		var sectorSize = 1 << dv.getUint16(30, true),
			miniSize = 1 << dv.getUint16(32, true)
		var nFAT = dv.getUint32(44, true),
			dirStart = dv.getUint32(48, true),
			cutoff = dv.getUint32(56, true) || 4096
		var miniFATStart = dv.getUint32(60, true),
			difatStart = dv.getUint32(68, true)
		var FREE = 0xffffffff,
			END = 0xfffffffe
		function off(s) {
			return (s + 1) * sectorSize
		}
		var fatSectors = []
		for (var i = 0; i < 109; i++) {
			var v = dv.getUint32(76 + i * 4, true)
			if (v === FREE || v === END) break
			fatSectors.push(v)
			if (fatSectors.length >= nFAT) break
		}
		var ds = difatStart,
			g = 0
		while (ds !== FREE && ds !== END && fatSectors.length < nFAT && g++ < 100000) {
			var base = off(ds),
				per = sectorSize / 4 - 1
			for (var j = 0; j < per; j++) {
				var vv = dv.getUint32(base + j * 4, true)
				if (vv !== FREE && vv !== END) fatSectors.push(vv)
			}
			ds = dv.getUint32(base + per * 4, true)
		}
		var perSec = sectorSize / 4,
			fat = new Uint32Array(fatSectors.length * perSec)
		for (var k = 0; k < fatSectors.length; k++) {
			var b0 = off(fatSectors[k])
			for (var m = 0; m < perSec; m++) fat[k * perSec + m] = dv.getUint32(b0 + m * 4, true)
		}
		function chain(start, table) {
			var out = [],
				s = start,
				gg = 0
			while (s !== END && s !== FREE && s < table.length && gg++ < 1000000) {
				out.push(s)
				s = table[s]
			}
			return out
		}
		function readSectors(start, size) {
			var secs = chain(start, fat),
				out = new Uint8Array(secs.length * sectorSize)
			for (var i2 = 0; i2 < secs.length; i2++) {
				var o = off(secs[i2])
				out.set(u8.subarray(o, Math.min(o + sectorSize, u8.length)), i2 * sectorSize)
			}
			return size != null && size <= out.length ? out.subarray(0, size) : out
		}
		var dirBytes = readSectors(dirStart, null),
			entries = []
		for (var e = 0; e + 128 <= dirBytes.length; e += 128) {
			var nameLen = dirBytes[e + 64] | (dirBytes[e + 65] << 8)
			if (nameLen > 64) nameLen = 64
			var dvv = new DataView(dirBytes.buffer, dirBytes.byteOffset + e, 128)
			entries.push({ name: utf16le(dirBytes, e, Math.max(0, nameLen / 2 - 1)), type: dirBytes[e + 66], start: dvv.getUint32(116, true), size: dvv.getUint32(120, true) })
		}
		var rootEntry = null
		for (var r = 0; r < entries.length; r++)
			if (entries[r].type === 5) {
				rootEntry = entries[r]
				break
			}
		var miniFat = null,
			miniStream = null
		function ensureMini() {
			if (miniFat) return
			var mb = miniFATStart === END || miniFATStart === FREE ? new Uint8Array(0) : readSectors(miniFATStart, null)
			miniFat = new Uint32Array(Math.floor(mb.length / 4))
			var mdv = new DataView(mb.buffer, mb.byteOffset, mb.byteLength)
			for (var i3 = 0; i3 < miniFat.length; i3++) miniFat[i3] = mdv.getUint32(i3 * 4, true)
			miniStream = rootEntry ? readSectors(rootEntry.start, null) : new Uint8Array(0)
		}
		function readEntry(en) {
			if (en.size < cutoff && en.type === 2) {
				ensureMini()
				var secs = chain(en.start, miniFat),
					out = new Uint8Array(secs.length * miniSize)
				for (var i4 = 0; i4 < secs.length; i4++) {
					var o2 = secs[i4] * miniSize
					out.set(miniStream.subarray(o2, o2 + miniSize), i4 * miniSize)
				}
				return out.subarray(0, en.size)
			}
			return readSectors(en.start, en.size)
		}
		return { entries: entries, readEntry: readEntry }
	}

	/* ---------- BIFF ---------- */
	function rk2num(rk) {
		var v
		if ((rk & 2) !== 0) v = rk >> 2
		else {
			var bf = new ArrayBuffer(8),
				dv = new DataView(bf)
			dv.setUint32(4, rk & 0xfffffffc, true)
			v = dv.getFloat64(0, true)
		}
		return (rk & 1) !== 0 ? v / 100 : v
	}
	function parseSSTBlocks(blocks) {
		var strs = [],
			bi = 0,
			p = 0
		function skipEmpty() {
			while (bi < blocks.length && p >= blocks[bi].length) {
				bi++
				p = 0
			}
		}
		function u8() {
			skipEmpty()
			return bi >= blocks.length ? 0 : blocks[bi][p++]
		}
		function u16() {
			var a = u8(),
				b = u8()
			return a | (b << 8)
		}
		function u32() {
			var a = u16(),
				b = u16()
			return a + b * 65536
		}
		u32()
		var uniq = u32()
		if (uniq > 2000000) uniq = 0
		for (var s = 0; s < uniq; s++) {
			skipEmpty()
			if (bi >= blocks.length) break
			var cch = u16(),
				grbit = u8()
			var wide = grbit & 0x01,
				ext = grbit & 0x04,
				rich = grbit & 0x08
			var cRun = rich ? u16() : 0,
				cbExt = ext ? u32() : 0
			var out = "",
				left = cch
			while (left > 0) {
				if (bi >= blocks.length) break
				var b = blocks[bi]
				if (p >= b.length) {
					bi++
					p = 0
					if (bi >= blocks.length) break
					wide = blocks[bi][p++] & 0x01
					continue
				}
				var avail = b.length - p
				var take = wide ? Math.min(left, avail >> 1) : Math.min(left, avail)
				if (take <= 0) {
					bi++
					p = 0
					if (bi >= blocks.length) break
					wide = blocks[bi][p++] & 0x01
					continue
				}
				if (wide) {
					out += utf16le(b, p, take)
					p += take * 2
				} else {
					out += bytesToStr(b, p, take)
					p += take
				}
				left -= take
			}
			var skip = cRun * 4 + cbExt
			while (skip > 0) {
				skipEmpty()
				if (bi >= blocks.length) break
				var av = blocks[bi].length - p,
					t2 = Math.min(skip, av)
				p += t2
				skip -= t2
			}
			strs.push(out)
		}
		return strs
	}
	function parseXLS(u8) {
		var cfb = readCFB(u8),
			wbEntry = null
		for (var i = 0; i < cfb.entries.length; i++) {
			var n = cfb.entries[i].name
			if (cfb.entries[i].type === 2 && (n === "Workbook" || n === "Book")) {
				wbEntry = cfb.entries[i]
				if (n === "Workbook") break
			}
		}
		if (!wbEntry) throw new Error("不是标准的 Excel 97-2003 文件（找不到 Workbook 流）")
		var data = cfb.readEntry(wbEntry)
		var dv = new DataView(data.buffer, data.byteOffset, data.byteLength)
		var sst = [],
			sheets = [],
			pos = 0,
			biffVer = 8,
			len = data.length
		while (pos + 4 <= len) {
			var rt = dv.getUint16(pos, true),
				rl = dv.getUint16(pos + 2, true),
				body = pos + 4
			if (body + rl > len) break
			if (rt === 0x0809) {
				biffVer = dv.getUint16(body, true) >= 0x0600 ? 8 : 5
			} else if (rt === 0x0085) {
				var lbPly = dv.getUint32(body, true),
					cch = data[body + 6],
					nm = ""
				if (biffVer === 8) {
					var fl = data[body + 7]
					nm = fl & 0x01 ? utf16le(data, body + 8, cch) : bytesToStr(data, body + 8, cch)
				} else nm = bytesToStr(data, body + 7, cch)
				sheets.push({ name: nm || "Sheet" + (sheets.length + 1), pos: lbPly })
			} else if (rt === 0x00fc) {
				var blocks = [data.subarray(body, body + rl)],
					q = body + rl
				while (q + 4 <= len && dv.getUint16(q, true) === 0x003c) {
					var cl = dv.getUint16(q + 2, true)
					blocks.push(data.subarray(q + 4, q + 4 + cl))
					q += 4 + cl
				}
				sst = parseSSTBlocks(blocks)
			} else if (rt === 0x000a && sheets.length > 0) break
			pos = body + rl
		}
		if (!sheets.length) sheets.push({ name: "Sheet1", pos: 0 })
		var out = []
		for (var si = 0; si < sheets.length; si++) out.push({ name: sheets[si].name, rows: parseSheetRecords(data, dv, sheets[si].pos, sst, biffVer) })
		return { sheets: out }
	}
	function parseSheetRecords(data, dv, start, sst, biffVer) {
		var cells = {},
			maxR = -1,
			maxC = -1,
			pos = start,
			len = data.length,
			started = false,
			lastF = null
		function put(r, c, v) {
			if (v === null || v === undefined || v === "") return
			if (!cells[r]) cells[r] = {}
			cells[r][c] = v
			if (r > maxR) maxR = r
			if (c > maxC) maxC = c
		}
		while (pos + 4 <= len) {
			var rt = dv.getUint16(pos, true),
				rl = dv.getUint16(pos + 2, true),
				b = pos + 4
			if (b + rl > len) break
			if (rt === 0x0809) {
				if (started) break
				started = true
			} else if (rt === 0x000a) break
			else if (rt === 0x00fd) put(dv.getUint16(b, true), dv.getUint16(b + 2, true), sst[dv.getUint32(b + 6, true)] || "")
			else if (rt === 0x0204) {
				var r1 = dv.getUint16(b, true),
					c1 = dv.getUint16(b + 2, true),
					cc = dv.getUint16(b + 6, true),
					sv = ""
				if (biffVer === 8) {
					var f1 = data[b + 8]
					sv = f1 & 0x01 ? utf16le(data, b + 9, cc) : bytesToStr(data, b + 9, cc)
				} else sv = bytesToStr(data, b + 8, cc)
				put(r1, c1, sv)
			} else if (rt === 0x0203) put(dv.getUint16(b, true), dv.getUint16(b + 2, true), dv.getFloat64(b + 6, true))
			else if (rt === 0x027e) put(dv.getUint16(b, true), dv.getUint16(b + 2, true), rk2num(dv.getUint32(b + 6, true)))
			else if (rt === 0x00bd) {
				var rr = dv.getUint16(b, true),
					c0 = dv.getUint16(b + 2, true),
					cnt = (rl - 6) / 6
				for (var ii = 0; ii < cnt; ii++) put(rr, c0 + ii, rk2num(dv.getUint32(b + 4 + ii * 6 + 2, true)))
			} else if (rt === 0x0006) {
				var fr = dv.getUint16(b, true),
					fc = dv.getUint16(b + 2, true)
				if (data[b + 12] === 0xff && data[b + 13] === 0xff) {
					if (data[b + 6] === 0x00) lastF = { r: fr, c: fc }
					else if (data[b + 6] === 0x01) put(fr, fc, data[b + 8] ? 1 : 0)
				} else put(fr, fc, dv.getFloat64(b + 6, true))
			} else if (rt === 0x0207) {
				if (lastF) {
					var sc = dv.getUint16(b, true),
						sv2 = ""
					if (biffVer === 8) {
						var f2 = data[b + 2]
						sv2 = f2 & 0x01 ? utf16le(data, b + 3, sc) : bytesToStr(data, b + 3, sc)
					} else sv2 = bytesToStr(data, b + 2, sc)
					put(lastF.r, lastF.c, sv2)
					lastF = null
				}
			}
			pos = b + rl
		}
		var rows = []
		for (var r2 = 0; r2 <= maxR; r2++) {
			var row = new Array(maxC + 1)
			for (var c2 = 0; c2 <= maxC; c2++) row[c2] = cells[r2] && cells[r2][c2] !== undefined ? cells[r2][c2] : null
			rows.push(row)
		}
		return rows
	}

	/* ---------- ZIP + XLSX ---------- */
	async function inflateRaw(u8) {
		if (typeof DecompressionStream === "undefined") throw new Error("当前浏览器不支持解压 xlsx，请换新版 Chrome/Edge/Safari，或另存为 .xls / .csv 再导入")
		var ds = new DecompressionStream("deflate-raw")
		var stream = new Blob([u8]).stream().pipeThrough(ds)
		return new Uint8Array(await new Response(stream).arrayBuffer())
	}
	async function readZip(u8) {
		var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength),
			eocd = -1
		for (var i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--) {
			if (dv.getUint32(i, true) === 0x06054b50) {
				eocd = i
				break
			}
		}
		if (eocd < 0) throw new Error("不是有效的 xlsx/zip 文件")
		var cnt = dv.getUint16(eocd + 10, true),
			cdOff = dv.getUint32(eocd + 16, true)
		var files = {},
			p = cdOff
		for (var k = 0; k < cnt && p + 46 <= u8.length; k++) {
			if (dv.getUint32(p, true) !== 0x02014b50) break
			var method = dv.getUint16(p + 10, true),
				csize = dv.getUint32(p + 20, true)
			var nlen = dv.getUint16(p + 28, true),
				elen = dv.getUint16(p + 30, true),
				clen = dv.getUint16(p + 32, true)
			var lho = dv.getUint32(p + 42, true),
				name = decodeText(u8.subarray(p + 46, p + 46 + nlen))
			var lnlen = dv.getUint16(lho + 26, true),
				lelen = dv.getUint16(lho + 28, true)
			var dstart = lho + 30 + lnlen + lelen
			files[name] = { method: method, raw: u8.subarray(dstart, dstart + csize) }
			p += 46 + nlen + elen + clen
		}
		var out = {}
		for (var nm in files) {
			var f = files[nm]
			out[nm] = f.method === 0 ? f.raw : await inflateRaw(f.raw)
		}
		return out
	}
	function unesc(s) {
		if (s.indexOf("&") < 0) return s
		return s
			.replace(/&lt;/g, "<")
			.replace(/&gt;/g, ">")
			.replace(/&quot;/g, '"')
			.replace(/&apos;/g, "'")
			.replace(/&#x([0-9a-fA-F]+);/g, function (a, h) {
				return String.fromCodePoint(parseInt(h, 16))
			})
			.replace(/&#(\d+);/g, function (a, d) {
				return String.fromCodePoint(parseInt(d, 10))
			})
			.replace(/&amp;/g, "&")
	}
	function colToIdx(ref) {
		var m = /^([A-Z]+)/.exec(ref)
		if (!m) return 0
		var s = m[1],
			n = 0
		for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64)
		return n - 1
	}
	async function parseXLSX(u8) {
		var zip = await readZip(u8)
		function dec(n) {
			return zip[n] ? decodeText(zip[n]) : null
		}
		var wb = dec("xl/workbook.xml")
		if (!wb) throw new Error("xlsx 缺少 workbook.xml")
		var rels = dec("xl/_rels/workbook.xml.rels") || "",
			relMap = {}
		;(rels.match(/<Relationship\b[^>]*\/>/g) || []).forEach(function (t) {
			var id = /Id="([^"]+)"/.exec(t),
				tg = /Target="([^"]+)"/.exec(t)
			if (id && tg) relMap[id[1]] = tg[1].replace(/^\/?xl\//, "").replace(/^\.\//, "")
		})
		var shared = [],
			ss = dec("xl/sharedStrings.xml")
		if (ss) {
			shared = (ss.match(/<si\b[^>]*>[\s\S]*?<\/si>|<si\b[^>]*\/>/g) || []).map(function (it) {
				return (it.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || [])
					.map(function (t) {
						return unesc(t.replace(/<t\b[^>]*>/, "").replace(/<\/t>/, ""))
					})
					.join("")
			})
		}
		var sheetTags = wb.match(/<sheet\b[^>]*\/>|<sheet\b[^>]*>[\s\S]*?<\/sheet>/g) || [],
			out = []
		for (var i = 0; i < sheetTags.length; i++) {
			var nm = /name="([^"]*)"/.exec(sheetTags[i]),
				rid = /r:id="([^"]*)"/.exec(sheetTags[i])
			var target = rid && relMap[rid[1]] ? "xl/" + relMap[rid[1]] : "xl/worksheets/sheet" + (i + 1) + ".xml"
			var xml = dec(target)
			if (xml == null) continue
			out.push({ name: nm ? unesc(nm[1]) : "Sheet" + (i + 1), rows: parseSheetXml(xml, shared) })
		}
		if (!out.length) throw new Error("xlsx 中没有找到工作表")
		return { sheets: out }
	}
	function parseSheetXml(xml, shared) {
		var rows = [],
			rowTags = xml.match(/<row\b[^>]*\/>|<row\b[^>]*>[\s\S]*?<\/row>/g) || [],
			maxC = 0,
			tmp = []
		rowTags.forEach(function (rt) {
			var rm = /\br="(\d+)"/.exec(rt)
			var ri = rm ? parseInt(rm[1], 10) - 1 : tmp.length
			var arr = [],
				ci = 0
			;(rt.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/g) || []).forEach(function (ct) {
				var refm = /\br="([A-Z]+\d+)"/.exec(ct)
				var c = refm ? colToIdx(refm[1]) : ci
				ci = c + 1
				var tm = /\bt="([^"]+)"/.exec(ct),
					type = tm ? tm[1] : "n",
					val = null
				if (type === "inlineStr") {
					val = (ct.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || [])
						.map(function (t) {
							return unesc(t.replace(/<t\b[^>]*>/, "").replace(/<\/t>/, ""))
						})
						.join("")
				} else {
					var vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(ct)
					if (vm) {
						var raw = unesc(vm[1])
						if (type === "s") val = shared[parseInt(raw, 10)] || ""
						else if (type === "str" || type === "e") val = raw
						else if (type === "b") val = raw === "1" ? 1 : 0
						else val = raw === "" ? null : parseFloat(raw)
					}
				}
				arr[c] = val === undefined ? null : val
				if (c + 1 > maxC) maxC = c + 1
			})
			tmp[ri] = arr
		})
		for (var i = 0; i < tmp.length; i++) {
			var src = tmp[i] || [],
				row = new Array(maxC)
			for (var c2 = 0; c2 < maxC; c2++) row[c2] = src[c2] === undefined ? null : src[c2]
			rows.push(row)
		}
		return rows
	}

	/* ---------- XML Spreadsheet 2003 ---------- */
	function parseSpreadsheetML(text) {
		var out = []
		var wsTags = text.match(/<Worksheet\b[\s\S]*?<\/Worksheet>/g) || []
		wsTags.forEach(function (ws, wi) {
			var nm = /ss:Name="([^"]*)"/.exec(ws)
			var rows = []
			var rowTags = ws.match(/<Row\b[^>]*\/>|<Row\b[^>]*>[\s\S]*?<\/Row>/g) || []
			rowTags.forEach(function (rt) {
				var arr = [],
					ci = 0
				;(rt.match(/<Cell\b[^>]*\/>|<Cell\b[^>]*>[\s\S]*?<\/Cell>/g) || []).forEach(function (ct) {
					var idx = /ss:Index="(\d+)"/.exec(ct)
					if (idx) ci = parseInt(idx[1], 10) - 1
					var dm = /<Data\b[^>]*>([\s\S]*?)<\/Data>/.exec(ct),
						tm = /ss:Type="([^"]*)"/.exec(ct),
						v = null
					if (dm) {
						var raw = unesc(dm[1].replace(/<[^>]+>/g, ""))
						v = tm && tm[1] === "Number" ? parseFloat(raw) : raw
					}
					arr[ci] = v
					ci++
				})
				rows.push(arr)
			})
			out.push({ name: nm ? unesc(nm[1]) : "Sheet" + (wi + 1), rows: rows })
		})
		if (!out.length) throw new Error("XML 表格里没有找到工作表")
		return { sheets: out }
	}

	function stripTags(s) {
		return unesc(
			s
				.replace(/<br\s*\/?>/gi, " ")
				.replace(/<[^>]+>/g, "")
				.replace(/&nbsp;/gi, " ")
		)
			.replace(/\s+/g, " ")
			.trim()
	}

	function parseHtmlTables(text) {
		var tables = text.match(/<table\b[\s\S]*?<\/table>/gi) || []
		var out = []
		tables.forEach(function (tb, ti) {
			var trs = tb.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []
			var rows = [],
				carry = {} // rowspan 结余
			trs.forEach(function (tr) {
				var arr = [],
					ci = 0
				function skipCarry() {
					while (carry[ci] && carry[ci].n > 0) {
						arr[ci] = carry[ci].v
						carry[ci].n--
						ci++
					}
				}
				var tds = tr.match(/<t[dh]\b[^>]*\/>|<t[dh]\b[^>]*>[\s\S]*?<\/t[dh]>/gi) || []
				tds.forEach(function (td) {
					skipCarry()
					var cs = /colspan\s*=\s*"?(\d+)/i.exec(td)
					var rs = /rowspan\s*=\s*"?(\d+)/i.exec(td)
					var span = cs ? Math.max(1, parseInt(cs[1], 10)) : 1
					var rspan = rs ? Math.max(1, parseInt(rs[1], 10)) : 1
					var txt = stripTags(td.replace(/^<t[dh]\b[^>]*>/i, "").replace(/<\/t[dh]>$/i, ""))
					var num = toNumMaybe(txt)
					arr[ci] = txt === "" ? null : num === null ? txt : num
					if (rspan > 1) carry[ci] = { v: arr[ci], n: rspan - 1 }
					ci += span
				})
				skipCarry()
				rows.push(arr)
			})
			if (rows.length) out.push({ name: "Table" + (ti + 1), rows: rows })
		})
		if (!out.length) throw new Error("没有从 HTML 中解析到表格")
		return { sheets: out }
	}

	function toNumMaybe(s) {
		if (typeof s === "number") return s
		if (s == null) return null
		var t = String(s).trim()
		if (t === "") return null
		var neg = /^\(.*\)$/.test(t) || /^-/.test(t)
		var cleaned = t.replace(/[()￥＄$,\s、]/g, "").replace(/^-/, "")
		if (cleaned === "" || !/^\d*\.?\d+(e[+-]?\d+)?$/i.test(cleaned)) return null
		var v = parseFloat(cleaned)
		if (!isFinite(v)) return null
		return neg ? -v : v
	}

	function parseCSV(text) {
		// 自动判断分隔符
		var head = text.slice(0, 5000)
		var cands = [",", "\t", ";", "|"]
		var best = ",",
			bestN = -1
		cands.forEach(function (d) {
			var n = head.split(d).length
			if (n > bestN) {
				bestN = n
				best = d
			}
		})
		var rows = [],
			row = [],
			cur = "",
			q = false
		for (var i = 0; i < text.length; i++) {
			var ch = text[i]
			if (q) {
				if (ch === '"') {
					if (text[i + 1] === '"') {
						cur += '"'
						i++
					} else q = false
				} else cur += ch
			} else if (ch === '"') q = true
			else if (ch === best) {
				row.push(cur)
				cur = ""
			} else if (ch === "\n") {
				row.push(cur)
				rows.push(row)
				row = []
				cur = ""
			} else if (ch !== "\r") cur += ch
		}
		if (cur !== "" || row.length) {
			row.push(cur)
			rows.push(row)
		}
		var conv = rows.map(function (r) {
			return r.map(function (c) {
				var t = String(c).trim()
				if (t === "") return null
				var n = toNumMaybe(t)
				return n === null ? t : n
			})
		})
		return { sheets: [{ name: "CSV", rows: conv }] }
	}

	/* ============================================================
	 * 5) 入口：自动识别文件类型
	 * ============================================================ */
	async function readWorkbook(buf, filename) {
		var u8 = u8of(buf)
		if (!u8.length) throw new Error("文件是空的")
		var name = (filename || "").toLowerCase()
		// OLE2 (.xls 97-2003)
		if (u8[0] === 0xd0 && u8[1] === 0xcf && u8[2] === 0x11 && u8[3] === 0xe0) {
			var r = parseXLS(u8)
			r.kind = "xls"
			return r
		}
		// ZIP (.xlsx/.xlsm)
		if (u8[0] === 0x50 && u8[1] === 0x4b) {
			var r2 = await parseXLSX(u8)
			r2.kind = "xlsx"
			return r2
		}
		var text = decodeText(u8)
		var headLower = text.slice(0, 4000).toLowerCase()
		if (headLower.indexOf("<?xml") >= 0 && /<worksheet\b/i.test(text)) {
			var r3 = parseSpreadsheetML(text)
			r3.kind = "xml2003"
			return r3
		}
		if (headLower.indexOf("<table") >= 0 || headLower.indexOf("<html") >= 0) {
			var r4 = parseHtmlTables(text)
			r4.kind = "html"
			return r4
		}
		if (name.slice(-4) === ".xls") throw new Error("无法识别这个 .xls 文件，请在 Excel/WPS 里另存为 .xlsx 或 .csv 后再导入")
		var r5 = parseCSV(text)
		r5.kind = "csv"
		return r5
	}

	var API = {
		readWorkbook: readWorkbook,
		decodeText: decodeText,
		toNumMaybe: toNumMaybe,
		parseCSV: parseCSV,
	}
	root.WDRead = API
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)
