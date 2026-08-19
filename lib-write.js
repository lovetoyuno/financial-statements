/* ============================================================
 * lib-write.js — 纯 JS 的 XLSX 生成引擎（零第三方依赖）
 * 输出带真实公式、样式、合并单元格、冻结窗格的 4 张工作表
 * ============================================================ */
;(function (root) {
	"use strict"

	/* ---------- CRC32 + ZIP ---------- */
	var CRC = null
	function crcTable() {
		if (CRC) return CRC
		CRC = new Uint32Array(256)
		for (var n = 0; n < 256; n++) {
			var c = n
			for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
			CRC[n] = c >>> 0
		}
		return CRC
	}
	function crc32(u8) {
		var t = crcTable(),
			c = 0xffffffff
		for (var i = 0; i < u8.length; i++) c = t[(c ^ u8[i]) & 0xff] ^ (c >>> 8)
		return (c ^ 0xffffffff) >>> 0
	}
	function bytes(s) {
		return new TextEncoder().encode(s)
	}
	async function deflateRaw(u8) {
		if (typeof CompressionStream === "undefined") return null
		try {
			var st = new Blob([u8]).stream().pipeThrough(new CompressionStream("deflate-raw"))
			return new Uint8Array(await new Response(st).arrayBuffer())
		} catch (e) {
			return null
		}
	}
	async function makeZip(files) {
		var parts = [],
			cd = [],
			off = 0,
			date = 20513,
			time = 0
		for (var i = 0; i < files.length; i++) {
			var name = bytes(files[i].name)
			var data = typeof files[i].data === "string" ? bytes(files[i].data) : files[i].data
			var crc = crc32(data),
				body = data,
				method = 0
			var comp = await deflateRaw(data)
			if (comp && comp.length < data.length) {
				body = comp
				method = 8
			}
			var lh = new Uint8Array(30 + name.length),
				dv = new DataView(lh.buffer)
			dv.setUint32(0, 0x04034b50, true)
			dv.setUint16(4, 20, true)
			dv.setUint16(6, 0x0800, true)
			dv.setUint16(8, method, true)
			dv.setUint16(10, time, true)
			dv.setUint16(12, date, true)
			dv.setUint32(14, crc, true)
			dv.setUint32(18, body.length, true)
			dv.setUint32(22, data.length, true)
			dv.setUint16(26, name.length, true)
			lh.set(name, 30)
			parts.push(lh, body)
			cd.push({ name: name, crc: crc, cs: body.length, us: data.length, method: method, off: off })
			off += lh.length + body.length
		}
		var cdParts = [],
			cdLen = 0
		for (var j = 0; j < cd.length; j++) {
			var e = cd[j],
				ch = new Uint8Array(46 + e.name.length),
				cv = new DataView(ch.buffer)
			cv.setUint32(0, 0x02014b50, true)
			cv.setUint16(4, 20, true)
			cv.setUint16(6, 20, true)
			cv.setUint16(8, 0x0800, true)
			cv.setUint16(10, e.method, true)
			cv.setUint16(12, time, true)
			cv.setUint16(14, date, true)
			cv.setUint32(16, e.crc, true)
			cv.setUint32(20, e.cs, true)
			cv.setUint32(24, e.us, true)
			cv.setUint16(28, e.name.length, true)
			cv.setUint32(42, e.off, true)
			ch.set(e.name, 46)
			cdParts.push(ch)
			cdLen += ch.length
		}
		var eo = new Uint8Array(22),
			ev = new DataView(eo.buffer)
		ev.setUint32(0, 0x06054b50, true)
		ev.setUint16(8, cd.length, true)
		ev.setUint16(10, cd.length, true)
		ev.setUint32(12, cdLen, true)
		ev.setUint32(16, off, true)
		var total = off + cdLen + 22,
			out = new Uint8Array(total),
			p = 0
		parts.concat(cdParts, [eo]).forEach(function (b) {
			out.set(b, p)
			p += b.length
		})
		return out
	}

	/* ---------- XML 单元格 ---------- */
	function esc(s) {
		return String(s == null ? "" : s)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/\r/g, "")
			.replace(/\n/g, "&#10;")
			.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
	}
	function colName(i) {
		var s = "",
			n = i + 1
		while (n > 0) {
			var m = (n - 1) % 26
			s = String.fromCharCode(65 + m) + s
			n = (n - 1 - m) / 26
		}
		return s
	}
	function numStr(v) {
		var n = Number(v)
		if (!isFinite(n)) n = 0
		n = Math.round(n * 1000000) / 1000000
		return String(n)
	}
	// 单元格构造器：S_=文本 N_=数字 F_=公式(带缓存值) B_=空白但有样式
	function S_(c, s, v) {
		return { c: c, s: s, t: "s", v: v }
	}
	function N_(c, s, v) {
		return { c: c, s: s, t: "n", v: v }
	}
	function F_(c, s, f, v) {
		return { c: c, s: s, t: "f", f: f, v: v }
	}
	function B_(c, s) {
		return { c: c, s: s, t: "b" }
	}
	function cellXml(r, cd) {
		var rf = colName(cd.c) + r,
			s = ' s="' + (cd.s || 0) + '"'
		if (cd.t === "b") return "<c r=\"" + rf + "\"" + s + "/>"
		if (cd.t === "f") {
			if (typeof cd.v === "string") return '<c r="' + rf + '"' + s + ' t="str"><f>' + esc(cd.f) + "</f><v>" + esc(cd.v) + "</v></c>"
			return '<c r="' + rf + '"' + s + "><f>" + esc(cd.f) + "</f>" + (cd.v == null ? "" : "<v>" + numStr(cd.v) + "</v>") + "</c>"
		}
		if (cd.t === "n") return '<c r="' + rf + '"' + s + "><v>" + numStr(cd.v) + "</v></c>"
		if (cd.v === "" || cd.v == null) return "<c r=\"" + rf + "\"" + s + "/>"
		return '<c r="' + rf + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + esc(cd.v) + "</t></is></c>"
	}
	function sheetXml(o) {
		var maxC = 0,
			maxR = 1
		var rowsXml = (o.rows || [])
			.map(function (rw) {
				if (rw.r > maxR) maxR = rw.r
				var cs = (rw.cells || [])
					.filter(function (x) {
						return x
					})
					.sort(function (a, b) {
						return a.c - b.c
					})
				cs.forEach(function (cd) {
					if (cd.c + 1 > maxC) maxC = cd.c + 1
				})
				return (
					'<row r="' +
					rw.r +
					'"' +
					(rw.ht ? ' ht="' + rw.ht + '" customHeight="1"' : "") +
					">" +
					cs
						.map(function (cd) {
							return cellXml(rw.r, cd)
						})
						.join("") +
					"</row>"
				)
			})
			.join("")
		var cols = (o.cols || [])
			.map(function (w, i) {
				return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'
			})
			.join("")
		var pane = ""
		if (o.freeze) pane = '<pane ySplit="' + o.freeze + '" topLeftCell="A' + (o.freeze + 1) + '" activePane="bottomLeft" state="frozen"/>'
		var merges = (o.merges || []).length ? '<mergeCells count="' + o.merges.length + '">' + o.merges.map(function (m) { return '<mergeCell ref="' + m + '"/>' }).join("") + "</mergeCells>" : ""
		return (
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
			'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
			'<dimension ref="A1:' + colName(Math.max(maxC - 1, 0)) + maxR + '"/>' +
			'<sheetViews><sheetView' + (o.tab ? ' tabSelected="1"' : "") + ' showGridLines="' + (o.grid === false ? "0" : "1") + '" workbookViewId="0">' + pane + "</sheetView></sheetViews>" +
			'<sheetFormatPr defaultRowHeight="15"/>' +
			(cols ? "<cols>" + cols + "</cols>" : "") +
			"<sheetData>" + rowsXml + "</sheetData>" +
			merges +
			'<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
			'<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
			"</worksheet>"
		)
	}

	/* ---------- 样式表 ---------- */
	var XFS = [
		{}, // 0 默认
		{ f: 2, al: "center" }, // 1 大标题
		{ f: 1, al: "center" }, // 2 副标题
		{ al: "center" }, // 3 居中
		{ f: 1, fl: 2, b: 1, al: "center", wrap: 1 }, // 4 表头
		{ b: 1 }, // 5 文本
		{ b: 1, al: "center" }, // 6 居中文本
		{ b: 1, nf: 164, al: "right" }, // 7 金额
		{ b: 1, nf: 165, al: "right" }, // 8 整数(万元)
		{ f: 1, b: 1, nf: 164 }, // 9 金额加粗
		{ f: 1, b: 1, nf: 165 }, // 10 整数加粗
		{ f: 8, b: 1, wrap: 1, va: "top" }, // 11 小字换行
		{ f: 4, fl: 8, b: 3, al: "center" }, // 12 P/Q 表头
		{ f: 1, fl: 3, b: 3 }, // 13 P/Q 标签
		{ f: 1, fl: 3, b: 3, nf: 164 }, // 14 P/Q 金额
		{ f: 6, fl: 4, b: 3 }, // 15 绿标签
		{ f: 6, fl: 4, b: 3, nf: 164 }, // 16 绿金额
		{ f: 5, fl: 5, b: 3 }, // 17 红标签
		{ f: 5, fl: 5, b: 3, nf: 164 }, // 18 红金额
		{ fl: 6, b: 1, wrap: 1 }, // 19 提醒(黄)
		{ f: 7 }, // 20 小标题
		{ f: 3 }, // 21 淡小字
		{ f: 1, fl: 9, b: 4 }, // 22 合计文本
		{ f: 1, fl: 9, b: 4, nf: 164 }, // 23 合计金额
		{ f: 5, b: 1, nf: 164 }, // 24 红字金额
		{ fl: 3, b: 3, wrap: 1 }, // 25 P/Q 文本
		{ f: 1, fl: 2, b: 1 }, // 26 表头左对齐
		{ fl: 6, b: 1, nf: 164 }, // 27 金额(有调整,黄底)
		{ f: 1, fl: 7, b: 1, al: "center" }, // 28 分录区表头
		{ f: 9, fl: 3, b: 3, nf: 164 }, // 29 P/Q 大数字
		{ f: 8, b: 1 }, // 30 小字
		{ f: 8, b: 1, al: "center" }, // 31 小字居中
		{ f: 1, b: 1, al: "center", fl: 6 }, // 32 居中加粗黄底
		{ f: 1, b: 1, al: "center", fl: 2 }, // 33 居中加粗蓝底
		{ f: 9, fl: 4, b: 3, nf: 164 }, // 34 绿底大数字
		{ f: 9, fl: 5, b: 3, nf: 164 }, // 35 红底大数字
		{ fl: 3, b: 1, nf: 164 }, // 36 调整后金额（浅蓝底）
		{ f: 1, fl: 6, b: 1, nf: 164 }, // 37 调整后金额（有调整，黄底加粗）
		{ fl: 3, b: 1, nf: 165 }, // 38 万元（浅蓝底）
		{ f: 1, fl: 9, b: 1, nf: 165 }, // 39 万元（有调整，橙底）
		{ fl: 9, b: 1, nf: 164 }, // 40 分录金额（橙底）
		{ fl: 7, b: 1, wrap: 1, f: 8 }, // 41 调整明细（灰底小字）
	]
	var S = {
		def: 0,
		title: 1,
		sub: 2,
		ctr: 3,
		head: 4,
		text: 5,
		ctrB: 6,
		num: 7,
		int: 8,
		numB: 9,
		intB: 10,
		wrap: 11,
		pqHead: 12,
		pqLab: 13,
		pqNum: 14,
		okLab: 15,
		okNum: 16,
		badLab: 17,
		badNum: 18,
		warn: 19,
		sect: 20,
		small: 21,
		totText: 22,
		totNum: 23,
		numRed: 24,
		pqText: 25,
		headL: 26,
		numHi: 27,
		adjHead: 28,
		pqBig: 29,
		smallB: 30,
		smallC: 31,
		ctrHi: 32,
		ctrHead: 33,
		okBig: 34,
		badBig: 35,
		numBase: 36,
		numHiB: 37,
		intBase: 38,
		intHi: 39,
		numAdj: 40,
		wrapHi: 41,
	}
	function fontXml(sz, bold, color) {
		return "<font>" + (bold ? "<b/>" : "") + '<sz val="' + sz + '"/>' + (color ? '<color rgb="' + color + '"/>' : "") + '<name val="宋体"/><charset val="134"/></font>'
	}
	function solid(c) {
		return '<fill><patternFill patternType="solid"><fgColor rgb="' + c + '"/><bgColor indexed="64"/></patternFill></fill>'
	}
	function stylesXml() {
		var fonts = [fontXml(11), fontXml(11, 1), fontXml(16, 1), '<font><sz val="9"/><color rgb="FF7F7F7F"/><name val="宋体"/><charset val="134"/></font>', fontXml(11, 1, "FFFFFFFF"), fontXml(11, 1, "FF9C0006"), fontXml(11, 1, "FF006100"), fontXml(12, 1), fontXml(9), fontXml(14, 1)]
		var fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', solid("FFD9E1F2"), solid("FFDDEBF7"), solid("FFC6EFCE"), solid("FFFFC7CE"), solid("FFFFF2CC"), solid("FFF2F2F2"), solid("FF4472C4"), solid("FFFCE4D6")]
		var thin = '<left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom>'
		var box = '<left style="thin"><color rgb="FF8EA9DB"/></left><right style="thin"><color rgb="FF8EA9DB"/></right><top style="thin"><color rgb="FF8EA9DB"/></top><bottom style="thin"><color rgb="FF8EA9DB"/></bottom>'
		var dbl = '<left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="double"><color rgb="FF808080"/></top><bottom style="double"><color rgb="FF808080"/></bottom>'
		var borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>", "<border>" + thin + "<diagonal/></border>", '<border><left/><right/><top/><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>', "<border>" + box + "<diagonal/></border>", "<border>" + dbl + "<diagonal/></border>"]
		var xfs = XFS.map(function (x) {
			var nf = x.nf || 0
			var al = '<alignment' + (x.al ? ' horizontal="' + x.al + '"' : "") + ' vertical="' + (x.va || "center") + '"' + (x.wrap ? ' wrapText="1"' : "") + "/>"
			return '<xf numFmtId="' + nf + '" fontId="' + (x.f || 0) + '" fillId="' + (x.fl || 0) + '" borderId="' + (x.b || 0) + '" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"' + (nf ? ' applyNumberFormat="1"' : "") + ">" + al + "</xf>"
		})
		return (
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
			'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
			'<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]\-#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0;[Red]\-#,##0"/></numFmts>' +
			'<fonts count="' + fonts.length + '">' + fonts.join("") + "</fonts>" +
			'<fills count="' + fills.length + '">' + fills.join("") + "</fills>" +
			'<borders count="' + borders.length + '">' + borders.join("") + "</borders>" +
			'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
			'<cellXfs count="' + xfs.length + '">' + xfs.join("") + "</cellXfs>" +
			'<cellStyles count="1"><cellStyle name="常规" xfId="0" builtinId="0"/></cellStyles>' +
			"</styleSheet>"
		)
	}

	/* ---------- 包结构 ---------- */
	function contentTypes(n) {
		var ov = ""
		for (var i = 1; i <= n; i++) ov += '<Override PartName="/xl/worksheets/sheet' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
		return (
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
			'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
			'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
			'<Default Extension="xml" ContentType="application/xml"/>' +
			'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
			ov +
			'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
			'<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
			'<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
			"</Types>"
		)
	}
	var ROOT_RELS =
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
		'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
		'<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
		'<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
		"</Relationships>"
	function workbookXml(names) {
		var sh = names
			.map(function (n, i) {
				return '<sheet name="' + esc(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'
			})
			.join("")
		return (
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
			'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
			'<workbookPr date1904="false"/><bookViews><workbookView activeTab="0"/></bookViews>' +
			"<sheets>" + sh + "</sheets>" +
			'<calcPr calcId="171027" fullCalcOnLoad="1"/>' +
			"</workbook>"
		)
	}
	function workbookRels(n) {
		var r = ""
		for (var i = 1; i <= n; i++) r += '<Relationship Id="rId' + i + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + i + '.xml"/>'
		r += '<Relationship Id="rId' + (n + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
		return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + r + "</Relationships>"
	}
	function coreXml(title) {
		var now = new Date().toISOString().replace(/\.\d+Z$/, "Z")
		return (
			'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
			'<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
			"<dc:title>" + esc(title || "科目余额表底稿") + "</dc:title><dc:creator>季报底稿调整工具</dc:creator><cp:lastModifiedBy>季报底稿调整工具</cp:lastModifiedBy>" +
			'<dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + now + "</dcterms:modified>" +
			"</cp:coreProperties>"
		)
	}
	var APP_XML =
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
		"<Application>季报底稿调整工具</Application></Properties>"

	/* ---------- Sheet1：季报底稿 ---------- */
	var RT_LABEL = { month: "月报", quarter: "季报", annual: "年报" }
	var COLS1 = [12, 20, 7, 16, 16, 16, 7, 16, 17, 12, 19, 6, 46, 40, 2.5, 26, 20, 8, 10, 18]
	function buildSheet1(model, calc, core) {
		var CAT = core.CAT,
			fmt = core.fmtAmt
		var accs = model.accounts || [],
			meta = model.meta || {},
			T = calc.totals
		var rows = [],
			merges = []
		var n = accs.length,
			R0 = 6,
			RE = 5 + n
		var keyRow = {},
			rowOf = {}
		accs.forEach(function (a, i) {
			keyRow[a.key] = R0 + i
		})
		calc.rows.forEach(function (r) {
			rowOf[r.key] = r
		})
		// 调整分录区行号预先算好，以便 I 列公式引用
		var secTitle = RE + 2,
			secHead = RE + 3,
			legRow = {},
			legList = [],
			rn = RE + 4
		;(model.adjustments || []).forEach(function (adj, ai) {
			var no = ai + 1,
				lines = adj.lines || []
			if (!lines.length) {
				legList.push({ r: rn, no: no, adj: adj, ln: null, first: true })
				rn++
				return
			}
			lines.forEach(function (ln, li) {
				legRow[no + "|" + li] = rn
				legList.push({ r: rn, no: no, li: li, adj: adj, ln: ln, first: li === 0, last: li === lines.length - 1 })
				rn++
			})
		})
		var legEnd = rn - 1,
			sumRow = rn
		var SR = "$S$" + R0 + ":$S$" + RE,
			TR = "$T$" + R0 + ":$T$" + RE

		function descendants(a) {
			var out = []
			accs.forEach(function (o) {
				var p = o.parentKey,
					g = 0
				while (p && g++ < 20) {
					if (p === a.key) {
						out.push(o)
						break
					}
					var pa = null
					for (var i = 0; i < accs.length; i++)
						if (accs[i].key === p) {
							pa = accs[i]
							break
						}
					p = pa ? pa.parentKey : null
				}
			})
			return out
		}
		function baseCell(r, rr) {
			if (r.baseUsed === "end") return "H" + rr
			if (r.baseUsed === "cum") return (r.baseDir === "借" ? "E" : "F") + rr
			if (r.baseUsed === "open") return "D" + rr
			return "0"
		}
		function legRef(t) {
			var lr = legRow[t.no + "|" + t.li]
			return lr ? (t.dir === "借" ? "F" : "G") + lr : null
		}

		/* 标题区 */
		rows.push({ r: 1, ht: 30, cells: [S_(0, S.title, meta.title || "科目余额表")] })
		rows.push({ r: 2, ht: 18, cells: [S_(0, S.sub, meta.period || "")] })
		rows.push({ r: 3, ht: 18, cells: [S_(0, S.ctr, meta.entity || "")] })
		merges.push("A1:N1", "A2:N2", "A3:N3")

		/* 表头两行 */
		var h1 = [S_(0, S.head, "科目编号"), S_(1, S.head, "科目名称"), S_(2, S.head, "期初"), S_(3, S.head, ""), S_(4, S.head, "本期发生"), S_(5, S.head, ""), S_(6, S.head, "余额（期末）"), S_(7, S.head, ""), S_(8, S.head, "调整后金额"), S_(9, S.head, "调整后（万元）"), S_(10, S.head, "调整净额"), S_(11, S.head, "笔数"), S_(12, S.head, "调整明细（逐笔，对应下方分录）"), S_(13, S.head, "校验提醒")]
		h1.push(S_(15, S.pqHead, "平衡校验（资产 = 负债 + 所有者权益）"), S_(16, S.pqHead, ""))
		h1.push(S_(17, S.head, "计算方向"), S_(18, S.head, "计入类别"), S_(19, S.head, "本行净贡献（借+贷-）"))
		rows.push({ r: 4, ht: 24, cells: h1 })
		rows.push({
			r: 5,
			ht: 20,
			cells: [S_(2, S.head, "方向"), S_(3, S.head, "金额"), S_(4, S.head, "借方"), S_(5, S.head, "贷方"), S_(6, S.head, "方向"), S_(7, S.head, "金额"), S_(15, S.ctrHead, "项目"), S_(16, S.ctrHead, "金额（元）")],
		})
		merges.push("A4:A5", "B4:B5", "C4:D4", "E4:F4", "G4:H4", "I4:I5", "J4:J5", "K4:K5", "L4:L5", "M4:M5", "N4:N5", "P4:Q4", "R4:R5", "S4:S5", "T4:T5")

		/* 数据区 */
		accs.forEach(function (a, i) {
			var rr = R0 + i,
				r = rowOf[a.key],
				c = []
			c.push(S_(0, S.text, a.code), S_(1, S.text, a.name))
			c.push(S_(2, S.ctrB, a.openDir), N_(3, S.num, a.openAmt), N_(4, S.num, a.dr), N_(5, S.num, a.cr), S_(6, S.ctrB, a.endDir), N_(7, S.num, a.endAmt))
			if (!r || a.cat === CAT.NONE) {
				c.push(B_(8, S.text), B_(9, S.int), B_(10, S.num), B_(11, S.ctrB), S_(12, S.wrap, ""), S_(13, S.smallB, "不计入合计（原表汇总行）"), B_(17, S.ctrB), S_(18, S.smallC, CAT.NONE), B_(19, S.num))
				rows.push({ r: rr, cells: c })
				return
			}
			// I 列：真实公式
			var parts = []
			if (a.hasChildren) {
				var sg = r.baseDir === "借" ? "+" : "-"
				descendants(a).forEach(function (d) {
					if (keyRow[d.key]) parts.push(sg + "T" + keyRow[d.key])
				})
			} else {
				var bc = baseCell(r, rr)
				if (bc !== "0") parts.push("+" + bc)
			}
			var refs = []
			r.trace.forEach(function (t) {
				var ref = legRef(t)
				if (ref) refs.push((t.dir === r.baseDir ? "+" : "-") + ref)
			})
			var f = parts.concat(refs).join("").replace(/^\+/, "")
			var hasAdj = refs.length > 0
			if (f === "") c.push(N_(8, S.numBase, 0))
			else c.push(F_(8, hasAdj ? S.numHiB : S.numBase, f, r.adjusted))
			c.push(F_(9, hasAdj ? S.intHi : S.intBase, "ROUND(I" + rr + "/10000,0)", Math.round(r.adjusted / 10000)))
			var bc2 = baseCell(r, rr)
			var kBase = a.hasChildren ? "H" + rr : bc2
			var kVal = core.R2 ? core.R2(r.adjusted - (a.hasChildren ? a.endAmt : r.baseAmt)) : r.adjusted - (a.hasChildren ? a.endAmt : r.baseAmt)
			c.push(F_(10, Math.abs(kVal) > 0.004 ? S.numHiB : S.num, "I" + rr + "-" + kBase, kVal))
			c.push(N_(11, r.trace.length ? S.ctrHi : S.ctrB, r.trace.length))
			// M 列：逐笔调整明细
			var det = r.trace.map(function (t) {
				var lr = legRow[t.no + "|" + t.li]
				return "#" + t.no + " " + t.title + "｜" + t.dir + " " + fmt(t.amount) + (t.dir === r.baseDir ? "（同向，加）" : "（反向，减）") + (t.memo ? "｜" + t.memo : "") + (lr ? "｜→第" + lr + "行" : "")
			})
			if (a.hasChildren) det.unshift("本行 = 下级明细合计（自动汇总）")
			c.push(S_(12, det.length ? S.wrapHi : S.wrap, det.join("\n")))
			var fl = (r.flags || []).slice()
			if (a.virtual) fl.unshift("新增科目：导入的底稿里没有这一行，基数按 0 处理" + (a.virtualParent ? "，归属「" + a.virtualParent + "」" : ""))
			else if (a.isZero && !a.hasChildren) fl.push("本期无发生、余额也为 0（保留列示）")
			c.push(S_(13, fl.length ? S.warn : S.smallB, fl.join("\n")))
			c.push(S_(17, S.ctrB, r.baseDir), S_(18, S.smallC, r.effCat || a.cat))
			if (r.effCat === CAT.NONE) c.push(B_(19, S.num))
			else if (a.hasChildren) {
				var own = []
				r.trace.forEach(function (t) {
					var ref2 = legRef(t)
					if (ref2) own.push((t.dir === "借" ? "+" : "-") + ref2)
				})
				var ownV = core.R2(r.adjDr - r.adjCr)
				if (own.length) c.push(F_(19, S.num, own.join("").replace(/^\+/, ""), ownV))
				else c.push(N_(19, S.num, 0))
			} else c.push(F_(19, S.num, 'IF(R' + rr + '="借",I' + rr + ",-I" + rr + ")", r.signed))
			rows.push({ r: rr, cells: c })
		})

		/* P/Q 平衡校验块 */
		var pq = []
		function addPq(label, formula, val, kind) {
			pq.push({ label: label, f: formula, v: val, kind: kind || "" })
		}
		addPq("一、资产合计", 'SUMIF(' + SR + ',"' + CAT.ASSET + '",' + TR + ")", T.asset, "big")
		addPq("二、负债合计", "-SUMIF(" + SR + ',"' + CAT.LIAB + '",' + TR + ")", T.liab, "big")
		addPq("三、所有者权益合计", "Q" + (R0 + 10) + "+Q" + (R0 + 9), T.equity, "big")
		addPq("四、负债 + 所有者权益", "Q" + (R0 + 1) + "+Q" + (R0 + 2), T.liabEquity, "big")
		addPq("差额（应为 0.00）", "Q" + R0 + "-Q" + (R0 + 3), T.diff, "diff")
		addPq("校验结论", 'IF(ABS(Q' + (R0 + 4) + ')<0.005,"✓ 平衡，底稿无误","✗ 不平衡，请检查是否漏计调整项")', T.ok ? "✓ 平衡，底稿无误" : "✗ 不平衡，请检查是否漏计调整项", T.ok ? "ok" : "bad")
		addPq("", null, null)
		addPq("收入合计", "-SUMIF(" + SR + ',"' + CAT.REV + '",' + TR + ")", T.rev)
		addPq("成本费用合计", "SUMIF(" + SR + ',"' + CAT.EXP + '",' + TR + ")", T.exp)
		addPq("本期未结转利润（收入-费用）", "Q" + (R0 + 7) + "-Q" + (R0 + 8), T.profit)
		addPq("权益类科目小计（4xxx）", "-SUMIF(" + SR + ',"' + CAT.EQUITY + '",' + TR + ")", T.equity4)
		addPq("", null, null)
		addPq("试算平衡：借方合计", "SUMIF(" + TR + ',">0")', T.drTotal)
		addPq("试算平衡：贷方合计", "-SUMIF(" + TR + ',"<0")', T.crTotal)
		addPq("试算差额（应为 0.00）", "Q" + (R0 + 12) + "-Q" + (R0 + 13), core.R2(T.drTotal - T.crTotal), "diff")
		addPq("", null, null)
		addPq("取数口径", null, calc.mode === "strict" ? "全部取期末余额" : "资产负债取期末余额；损益类取本期累计发生额；本年利润/利润分配取期初", "text")
		addPq("展示口径", null, calc.pres === "net" ? "按一级科目净额定方向（推荐）" : calc.pres === "gross" ? "明细科目逐行方向重分类" : "严格按科目属性，不重分类", "text")
		addPq("调整笔数", null, (model.adjustments || []).length + " 条，共 " + legList.length + " 行分录", "text")
		addPq("校验提醒", null, "错误 " + calc.errCount + " 项，警告 " + calc.warnCount + " 项（详见「校验提醒」工作表）", "text")
		pq.forEach(function (item, i) {
			var rr = R0 + i
			var row = null
			for (var k = 0; k < rows.length; k++)
				if (rows[k].r === rr) {
					row = rows[k]
					break
				}
			if (!row) {
				row = { r: rr, cells: [] }
				rows.push(row)
			}
			if (item.label === "" && item.f === null && item.v === null) return
			var ls = item.kind === "ok" ? S.okLab : item.kind === "bad" ? S.badLab : item.kind === "diff" ? S.pqLab : S.pqLab
			var ns = item.kind === "big" ? S.pqBig : item.kind === "diff" ? (Math.abs(item.v) < 0.005 ? S.okBig : S.badBig) : item.kind === "ok" ? S.okNum : item.kind === "bad" ? S.badNum : S.pqNum
			row.cells.push(S_(15, ls, item.label))
			if (item.kind === "text" || item.kind === "ok" || item.kind === "bad") {
				if (item.f) row.cells.push(F_(16, item.kind === "ok" ? S.okLab : item.kind === "bad" ? S.badLab : S.pqText, item.f, item.v))
				else row.cells.push(S_(16, item.kind === "text" ? S.pqText : S.pqLab, item.v))
			} else if (item.f) row.cells.push(F_(16, ns, item.f, item.v))
			else row.cells.push(N_(16, ns, item.v))
		})
		rows.sort(function (a, b) {
			return a.r - b.r
		})

		/* 调整分录区 */
		rows.push({ r: secTitle, ht: 22, cells: [S_(0, S.sect, "调整 / 补充分录明细（上方 I 列公式直接引用本区 F、G 列金额，双向可追溯）")] })
		rows.push({
			r: secHead,
			ht: 20,
			cells: [S_(0, S.adjHead, "#"), S_(1, S.adjHead, "科目编号"), S_(2, S.adjHead, "科目名称"), S_(3, S.adjHead, "方向"), S_(4, S.adjHead, "摘要"), S_(5, S.adjHead, "借方金额"), S_(6, S.adjHead, "贷方金额"), S_(7, S.adjHead, "影响底稿行"), S_(8, S.adjHead, "调整事项"), S_(9, S.adjHead, "配平"), S_(11, S.adjHead, "说明 / 依据")],
		})
		merges.push("A" + secTitle + ":N" + secTitle, "L" + secHead + ":N" + secHead)
		var accByKey = {}
		accs.forEach(function (a) {
			accByKey[a.key] = a
		})
		legList.forEach(function (L) {
			var c = [],
				info = calc.adjInfo[L.no - 1] || {}
			c.push(L.first ? S_(0, S.ctrHead, "#" + L.no) : B_(0, S.text))
			if (!L.ln) {
				c.push(S_(1, S.text, "（无分录行）"), B_(2, S.text), B_(3, S.ctrB), B_(4, S.text), B_(5, S.num), B_(6, S.num), B_(7, S.smallC))
			} else {
				var lk = info.lineKeys && info.lineKeys[L.li] ? info.lineKeys[L.li] : L.ln.key
				var a = accByKey[lk] || accByKey[L.ln.key],
					dir = L.ln.dir === "贷" ? "贷" : "借",
					amt = core.num(L.ln.amount)
				/* 底稿里没这个明细时，金额已并入上级行，把原写的明细名注出来 */
				var srcNm = core.txt(L.ln.name) || core.txt(L.ln.code)
				var merged = !!(a && srcNm && String(a.code) !== String(L.ln.code || "") )
				var shownNm = a ? (merged ? a.name + "（并入：" + srcNm + "）" : a.name) : "！这行没选科目，金额未计入"
				c.push(S_(1, S.text, a ? a.code : "！未选科目"), S_(2, S.text, shownNm), S_(3, S.ctrB, dir), S_(4, S.text, L.ln.memo || ""))
				c.push(dir === "借" ? N_(5, S.numAdj, amt) : B_(5, S.num))
				c.push(dir === "贷" ? N_(6, S.numAdj, amt) : B_(6, S.num))
				c.push(S_(7, S.smallC, a && keyRow[a.key] ? "→ I" + keyRow[a.key] : "—"))
			}
			if (L.first) {
				c.push(S_(8, S.text, info.title || L.adj.title || ""))
				c.push(S_(9, info.balanced ? S.okLab : S.badLab, info.balanced ? "借=贷 ✓" : "差 " + fmt(info.diff || 0) + " ✗"))
				c.push(S_(11, S.smallB, L.adj.note || ""))
			}
			rows.push({ r: L.r, cells: c })
		})
		if (legList.length) {
			rows.push({
				r: sumRow,
				cells: [
					S_(0, S.totText, "合计"),
					S_(1, S.totText, "全部调整合计"),
					B_(2, S.totText),
					B_(3, S.totText),
					B_(4, S.totText),
					F_(5, S.totNum, "SUM(F" + (RE + 4) + ":F" + legEnd + ")", calc.adjTotalDr),
					F_(6, S.totNum, "SUM(G" + (RE + 4) + ":G" + legEnd + ")", calc.adjTotalCr),
					B_(7, S.totText),
					F_(8, S.totText, 'IF(ABS(F' + sumRow + "-G" + sumRow + ')<0.005,"✓ 全部分录借贷平衡","✗ 分录不平衡，差额 "&TEXT(F' + sumRow + "-G" + sumRow + ',"#,##0.00"))', Math.abs(core.R2(calc.adjTotalDr - calc.adjTotalCr)) < 0.005 ? "✓ 全部分录借贷平衡" : "✗ 分录不平衡"),
					B_(9, S.totText),
				],
			})
			merges.push("I" + sumRow + ":N" + sumRow)
		}
		return sheetXml({ rows: rows, cols: COLS1, merges: merges, freeze: 5, tab: 1 })
	}

	/* ---------- Sheet2：调整分录 ---------- */
	function buildSheet2(model, calc, core) {
		var fmt = core.fmtAmt,
			rows = [],
			merges = [],
			accByKey = {}
		;(model.accounts || []).forEach(function (a) {
			accByKey[a.key] = a
		})
		rows.push({ r: 1, ht: 26, cells: [S_(0, S.title, "调整 / 补充分录清单")] })
		merges.push("A1:K1")
		rows.push({ r: 2, ht: 20, cells: [S_(0, S.head, "#"), S_(1, S.head, "调整事项"), S_(2, S.head, "科目编号"), S_(3, S.head, "科目名称"), S_(4, S.head, "方向"), S_(5, S.head, "借方金额"), S_(6, S.head, "贷方金额"), S_(7, S.head, "摘要"), S_(8, S.head, "影响底稿行"), S_(9, S.head, "配平检查"), S_(10, S.head, "说明 / 依据")] })
		var r = 3,
			totDr = 0,
			totCr = 0
		;(model.adjustments || []).forEach(function (adj, ai) {
			var no = ai + 1,
				info = calc.adjInfo[ai] || {},
				lines = adj.lines || [],
				start = r
			if (!lines.length) {
				rows.push({ r: r, cells: [S_(0, S.ctrHead, "#" + no), S_(1, S.text, adj.title || "未命名调整"), S_(2, S.text, "（无分录行）"), B_(3, S.text), B_(4, S.ctrB), B_(5, S.num), B_(6, S.num), B_(7, S.text), B_(8, S.smallC), S_(9, S.badLab, "✗ 空调整"), S_(10, S.smallB, adj.note || "")] })
				r++
				return
			}
			lines.forEach(function (ln, li) {
				var a = accByKey[info.lineKeys && info.lineKeys[li] ? info.lineKeys[li] : ln.key] || accByKey[ln.key],
					dir = ln.dir === "贷" ? "贷" : "借",
					amt = core.num(ln.amount)
				if (dir === "借") totDr += amt
				else totCr += amt
				var c = [li === 0 ? S_(0, S.ctrHead, "#" + no) : B_(0, S.text), li === 0 ? S_(1, S.text, adj.title || "未命名调整") : B_(1, S.text)]
				c.push(S_(2, S.text, a ? a.code : "！未选科目"), S_(3, S.text, a ? (String(a.code) !== String(ln.code || "") && (core.txt(ln.name) || core.txt(ln.code)) ? a.name + "（并入：" + (core.txt(ln.name) || core.txt(ln.code)) + "）" : a.name) : "！这行没选科目，金额未计入"), S_(4, S.ctrB, dir))
				c.push(dir === "借" ? N_(5, S.numAdj, amt) : B_(5, S.num), dir === "贷" ? N_(6, S.numAdj, amt) : B_(6, S.num))
				c.push(S_(7, S.text, ln.memo || ""), S_(8, S.smallC, a ? "→ " + a.code : "—"))
				if (li === 0) c.push(S_(9, info.balanced ? S.okLab : S.badLab, info.balanced ? "借=贷 ✓" : "差 " + fmt(info.diff || 0) + " ✗"), S_(10, S.smallB, adj.note || ""))
				rows.push({ r: r, cells: c })
				r++
			})
			rows.push({
				r: r,
				cells: [B_(0, S.text), S_(1, S.smallB, "#" + no + " 小计"), B_(2, S.text), B_(3, S.text), B_(4, S.ctrB), F_(5, S.numB, "SUM(F" + start + ":F" + (r - 1) + ")", info.sumDr || 0), F_(6, S.numB, "SUM(G" + start + ":G" + (r - 1) + ")", info.sumCr || 0), F_(7, S.smallB, 'IF(ABS(F' + r + "-G" + r + ')<0.005,"借贷平衡","不平！")', info.balanced ? "借贷平衡" : "不平！"), B_(8, S.text), B_(9, S.text), B_(10, S.text)],
			})
			if (li0(adj)) merges.push("B" + start + ":B" + (r - 1))
			r++
		})
		function li0(adj) {
			return (adj.lines || []).length > 1
		}
		rows.push({ r: r + 1, cells: [S_(0, S.totText, "合计"), S_(1, S.totText, "全部调整（" + (model.adjustments || []).length + " 条）"), B_(2, S.totText), B_(3, S.totText), B_(4, S.totText), N_(5, S.totNum, core.R2(totDr)), N_(6, S.totNum, core.R2(totCr)), S_(7, Math.abs(core.R2(totDr - totCr)) < 0.005 ? S.okLab : S.badLab, Math.abs(core.R2(totDr - totCr)) < 0.005 ? "✓ 借贷平衡" : "✗ 差 " + fmt(core.R2(totDr - totCr))), B_(8, S.totText), B_(9, S.totText), B_(10, S.totText)] })
		return sheetXml({ rows: rows, cols: [8, 26, 12, 20, 7, 16, 16, 30, 12, 14, 36], merges: merges, freeze: 2 })
	}

	/* ---------- Sheet3：平衡校验 ---------- */
	function buildSheet3(model, calc, core) {
		var CAT = core.CAT,
			T = calc.totals,
			imp = calc.import || {},
			rows = [],
			merges = [],
			r = 1
		function title(t) {
			rows.push({ r: r, ht: 24, cells: [S_(0, S.sect, t)] })
			merges.push("A" + r + ":E" + r)
			r++
		}
		function kv(label, val, kind, note) {
			var ls = kind === "ok" ? S.okLab : kind === "bad" ? S.badLab : S.pqLab
			var ns = kind === "big" ? S.pqBig : kind === "ok" ? S.okBig : kind === "bad" ? S.badBig : S.pqNum
			var c = [S_(0, ls, label)]
			if (typeof val === "string") c.push(S_(1, kind === "ok" ? S.okLab : kind === "bad" ? S.badLab : S.pqText, val))
			else c.push(N_(1, ns, val))
			if (note) c.push(S_(2, S.smallB, note))
			rows.push({ r: r, cells: c })
			r++
		}
		rows.push({ r: r, ht: 28, cells: [S_(0, S.title, "平衡校验：资产 = 负债 + 所有者权益")] })
		merges.push("A1:E1")
		r += 2
		title("一、三大总额（调整后）")
		kv("资产合计", T.asset, "big")
		kv("负债合计", T.liab, "big")
		kv("所有者权益合计", T.equity, "big")
		kv("负债 + 所有者权益", T.liabEquity, "big")
		kv("差额（应为 0.00）", T.diff, T.ok ? "ok" : "bad")
		kv("校验结论", T.ok ? "✓ 平衡，底稿无误" : "✗ 不平衡，请检查漏计项", T.ok ? "ok" : "bad")
		r++
		title("二、所有者权益构成")
		kv("权益类科目小计（4xxx）", T.equity4, "", "实收资本/专项储备/利润分配等")
		kv("本期未结转利润", T.profit, "", "= 收入 " + core.fmtAmt(T.rev) + " − 成本费用 " + core.fmtAmt(T.exp))
		kv("收入合计", T.rev)
		kv("成本费用合计", T.exp)
		r++
		title("三、试算平衡（调整后全部科目）")
		kv("借方合计", T.drTotal)
		kv("贷方合计", T.crTotal)
		kv("差额（应为 0.00）", core.R2(T.drTotal - T.crTotal), Math.abs(core.R2(T.drTotal - T.crTotal)) < 0.005 ? "ok" : "bad")
		r++
		title("四、导入数据自检（系统导出原始数，不含调整）")
		kv("期末余额：借方合计", imp.endDr || 0)
		kv("期末余额：贷方合计", imp.endCr || 0)
		kv("期末差额", imp.endDiff || 0, Math.abs(imp.endDiff || 0) < 0.005 ? "ok" : "bad")
		kv("期初余额：借 / 贷", core.fmtAmt(imp.openDr || 0) + "  /  " + core.fmtAmt(imp.openCr || 0), Math.abs(imp.openDiff || 0) < 0.005 ? "ok" : "bad")
		kv("本期发生：借 / 贷", core.fmtAmt(imp.hapDr || 0) + "  /  " + core.fmtAmt(imp.hapCr || 0), Math.abs(imp.hapDiff || 0) < 0.005 ? "ok" : "bad")
		r++
		title("五、分类明细（每一项如何计入合计）")
		rows.push({ r: r, ht: 20, cells: [S_(0, S.head, "计入类别"), S_(1, S.head, "科目"), S_(2, S.head, "计入金额（正数）"), S_(3, S.head, "有向金额（借+贷-）"), S_(4, S.head, "说明")] })
		r++
		var order = [CAT.ASSET, CAT.LIAB, CAT.EQUITY, CAT.REV, CAT.EXP]
		order.forEach(function (cat) {
			var list = (calc.groups[cat] || []).slice().sort(function (a, b) {
				return Math.abs(b.signed) - Math.abs(a.signed)
			})
			var sign = cat === CAT.ASSET || cat === CAT.EXP ? 1 : -1
			var sum = 0
			list.forEach(function (it) {
				sum += it.signed
				var note = ""
				if (it.rows && it.rows.length > 1) note = "含 " + it.rows.length + " 个明细科目，已按净额合并"
				else if (it.rows && it.rows[0] && it.rows[0].acc.cat !== cat) note = "原属「" + it.rows[0].acc.cat + "」，按余额方向重分类"
				rows.push({ r: r, cells: [S_(0, S.smallC, cat), S_(1, S.text, it.label), N_(2, S.num, core.R2(sign * it.signed)), N_(3, S.num, it.signed), S_(4, S.smallB, note)] })
				r++
			})
			rows.push({ r: r, cells: [S_(0, S.totText, cat), S_(1, S.totText, cat + "小计"), N_(2, S.totNum, core.R2(sign * sum)), N_(3, S.totNum, core.R2(sum)), B_(4, S.totText)] })
			r += 2
		})
		return sheetXml({ rows: rows, cols: [30, 34, 20, 20, 46], merges: merges, freeze: 2, grid: false })
	}

	/* ---------- Sheet4：校验提醒 ---------- */
	function buildSheet4(model, calc, core) {
		var rows = [],
			merges = [],
			r = 1
		rows.push({ r: r, ht: 28, cells: [S_(0, S.title, "校验提醒与易错点自查")] })
		merges.push("A1:D1")
		r += 2
		rows.push({ r: r, ht: 22, cells: [S_(0, S.sect, "一、本次校验结果（错误 " + calc.errCount + " 项，警告 " + calc.warnCount + " 项）")] })
		merges.push("A" + r + ":D" + r)
		r++
		rows.push({ r: r, ht: 20, cells: [S_(0, S.head, "序号"), S_(1, S.head, "级别"), S_(2, S.head, "类型"), S_(3, S.head, "说明")] })
		r++
		if (!(calc.issues || []).length) {
			rows.push({ r: r, cells: [S_(0, S.ctrB, "1"), S_(1, S.okLab, "通过"), S_(2, S.text, "无异常"), S_(3, S.text, "未发现问题：分录均借贷相等、科目均已选定、导入数据试算平衡")] })
			r++
		} else {
			calc.issues.forEach(function (it, i) {
				rows.push({ r: r, cells: [S_(0, S.ctrB, String(i + 1)), S_(1, it.level === "error" ? S.badLab : S.warn, it.level === "error" ? "错误" : "警告"), S_(2, S.text, it.tag || ""), S_(3, S.text, it.text || "")] })
				r++
			})
		}
		r++
		rows.push({ r: r, ht: 22, cells: [S_(0, S.sect, "二、手工做底稿的两个易错点，本工具如何防住")] })
		merges.push("A" + r + ":D" + r)
		r++
		var tips = [
			["易错点 1", "漏加项目", "每一笔调整都会自动落到对应科目的 I 列公式里，并在 L、M 列列出笔数与逐笔明细；只要分录录入了，就不可能漏加。反过来，如果 P/Q 列差额不为 0，说明确实还有在途事项没录入。"],
			["易错点 2", "余额方向与常规相反", "工具不会把方向摆正，而是保持导出时的方向：本行为借方余额就「加借减贷」，为贷方余额就「加贷减借」，R 列会标出每行实际使用的计算方向，N 列会对方向反向的科目单独提醒。"],
			["延伸检查", "方向翻转", "如果某行按本身方向计算后变成负数（比如贷方余额被冲到借方），N 列会提示「方向反转」，请确认是真实变向还是金额录反了。"],
			["延伸检查", "父子科目重复", "汇总只取明细科目＋记在父级的直接调整，不会把父级和下级重复计入；父级余额与下级合计不一致时会在上方列出警告。"],
			["延伸检查", "损益类取数", "月报取本期发生额；季报取本年累计发生额；半年报与年报口径完全相同，同样取本年累计发生额并展开明细科目；三种口径下本年利潤、利潤分配都只取期初数，否则会把已结转的利潤重复算一次。"],
			["延伸检查", "行数不固定", "导入时自动识别表头与数据区：科目多几行少几行、旧科目停用、本期不发生且余额为 0，都不影响计算；调整用到底稿上没有的科目时，自动新增一行（基数 0）并在 N 列标注；如果漏了整行，导入自校验会直接报「期末余额本身不平」。"],
			["延伸检查", "报表上才有的四个科目", "其他流动资产（1990）、其他非流动资产（1991）、其他流动负债（2990）、其他非流动负债（2991）余额表上没有但报表需要填，已内置在科目选择里，可直接对它们做调整。"],
		]
		rows.push({ r: r, ht: 20, cells: [S_(0, S.head, "类别"), S_(1, S.head, "事项"), S_(2, S.head, "说明"), S_(3, S.head, "")] })
		merges.push("C" + r + ":D" + r)
		r++
		tips.forEach(function (t) {
			rows.push({ r: r, cells: [S_(0, S.ctrB, t[0]), S_(1, S.text, t[1]), S_(2, S.wrap, t[2]), B_(3, S.wrap)] })
			merges.push("C" + r + ":D" + r)
			r++
		})
		return sheetXml({ rows: rows, cols: [12, 24, 90, 30], merges: merges, freeze: 0, grid: false })
	}

	/* ---------- 入口 ---------- */
	async function buildXlsx(model, calc, core) {
		var dr = 0,
			cr = 0
		;(calc.adjInfo || []).forEach(function (a) {
			dr += a.sumDr || 0
			cr += a.sumCr || 0
		})
		calc.adjTotalDr = core.R2(dr)
		calc.adjTotalCr = core.R2(cr)
		var rtn = RT_LABEL[(model.options && model.options.reportType) || calc.reportType || "quarter"] || "季报"
		var names = [rtn + "底稿", "调整分录", "平衡校验", "校验提醒"]
		var s1 = buildSheet1(model, calc, core),
			s2 = buildSheet2(model, calc, core),
			s3 = buildSheet3(model, calc, core),
			s4 = buildSheet4(model, calc, core)
		var files = [
			{ name: "[Content_Types].xml", data: contentTypes(4) },
			{ name: "_rels/.rels", data: ROOT_RELS },
			{ name: "docProps/core.xml", data: coreXml((model.meta || {}).title) },
			{ name: "docProps/app.xml", data: APP_XML },
			{ name: "xl/workbook.xml", data: workbookXml(names) },
			{ name: "xl/_rels/workbook.xml.rels", data: workbookRels(4) },
			{ name: "xl/styles.xml", data: stylesXml() },
			{ name: "xl/worksheets/sheet1.xml", data: s1 },
			{ name: "xl/worksheets/sheet2.xml", data: s2 },
			{ name: "xl/worksheets/sheet3.xml", data: s3 },
			{ name: "xl/worksheets/sheet4.xml", data: s4 },
		]
		return await makeZip(files)
	}
	function fileName(model) {
		var m = model.meta || {},
			p = (m.period || "").replace(/[^0-9]/g, "").slice(0, 6)
		var e = (m.entity || "").replace(/[\\/:*?"<>|\s]/g, "").slice(0, 18)
		var lab = RT_LABEL[(model.options && model.options.reportType) || "quarter"] || "季报"
		return lab + "底稿" + (p ? "_" + p : "") + (e ? "_" + e : "") + ".xlsx"
	}

	var API = { buildXlsx: buildXlsx, fileName: fileName, makeZip: makeZip, sheetXml: sheetXml, stylesXml: stylesXml, S: S }
	root.WDWrite = API
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)
