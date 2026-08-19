;(function (root) {
	"use strict"

	/* 识别「科目余额表下半部分自带的调整分录区」并还原成调整项。
	   典型结构（列位置不固定，靠内容自动探测）：
	     科目名称列 | 方向列(借/贷) | 借方金额列 | 贷方金额列 | 摘要列
	   每组分录之间用空行隔开，组内第一行的摘要作为这条调整的名称。 */

	function txt(v) {
		if (v === null || v === undefined) return ""
		return String(v)
			.replace(/\u00a0/g, " ")
			.replace(/\s+/g, " ")
			.trim()
	}

	function num(v) {
		if (v === null || v === undefined || v === "") return 0
		if (typeof v === "number") return isFinite(v) ? v : 0
		var s = String(v)
			.replace(/[,\s\u00a0¥￥]/g, "")
			.replace(/[－−—–]/g, "-")
		var neg = false
		if (/^\(.*\)$/.test(s)) {
			neg = true
			s = s.slice(1, -1)
		}
		var n = parseFloat(s)
		if (!isFinite(n)) return 0
		return neg ? -n : n
	}

	function r2(n) {
		return Math.round(n * 100) / 100
	}

	var DIRW = { 借: "借", 贷: "贷", 平: "平", 借方: "借", 贷方: "贷" }

	function dirOf(v) {
		return DIRW[txt(v)] || ""
	}

	function isNumLike(v) {
		if (typeof v === "number") return isFinite(v)
		var s = txt(v).replace(/[,\s]/g, "")
		if (!s) return false
		return /^[-－−—–(]?\d+(\.\d+)?\)?$/.test(s)
	}

	/* 合计 / 小计行不是分录 */
	var TOTAL_RE = /^(合计|小计|总计|差额|平衡|检查|校验)/

	function pickCols(area, width) {
		var stat = []
		var c
		for (c = 0; c < width; c++) stat.push({ c: c, n: 0, t: 0, d: 0, len: 0 })
		area.forEach(function (r) {
			for (var i = 0; i < width; i++) {
				var v = r.cells[i]
				var s = txt(v)
				if (!s) continue
				if (dirOf(v)) stat[i].d++
				else if (isNumLike(v)) stat[i].n++
				else {
					stat[i].t++
					stat[i].len += s.length
				}
			}
		})
		var nameCol = -1,
			dirCol = -1,
			memoCol = -1
		stat.forEach(function (s) {
			if (s.t > 0 && (nameCol < 0 || s.t > stat[nameCol].t)) nameCol = s.c
		})
		stat.forEach(function (s) {
			if (s.d > 0 && (dirCol < 0 || s.d > stat[dirCol].d)) dirCol = s.c
		})
		stat.forEach(function (s) {
			if (s.c === nameCol || s.t === 0) return
			if (memoCol < 0 || s.len > stat[memoCol].len) memoCol = s.c
		})
		var amt = stat
			.filter(function (s) {
				return s.n > 0
			})
			.map(function (s) {
				return s.c
			})
		return {
			name: nameCol,
			dir: dirCol,
			dr: amt.length ? amt[0] : -1,
			cr: amt.length > 1 ? amt[1] : -1,
			memo: memoCol
		}
	}

	function resolveName(coa, name) {
		var out = { code: "", name: name, path: "", how: "", ok: false }
		if (!name) return out
		if (!coa || !coa.resolve) return out
		/* 手写的科目名常常被截断（如「其他应收款-国内三」），逐级去尾再试 */
		var cands = [name]
		var segs = name
			.split(/[-－—–−\/]/)
			.map(function (s) {
				return s.trim()
			})
			.filter(Boolean)
		for (var si = segs.length - 1; si >= 1; si--) cands.push(segs.slice(0, si).join("-"))
		var r = null,
			used = name
		for (var ci = 0; ci < cands.length; ci++) {
			if (!cands[ci]) continue
			try {
				r = coa.resolve(cands[ci])
			} catch (e) {
				r = null
			}
			if (r && r.ok && r.code) {
				used = cands[ci]
				break
			}
			r = null
		}
		if (!r || !r.ok || !r.code) return out
		if (used !== name) {
			out.ok = true
			out.code = r.code
			out.how = (r.how || "") + "+去尾"
			out.name = name
			out.path = (r.rec && r.rec.path) || ""
			return out
		}
		out.ok = true
		out.code = r.code
		out.how = r.how || ""
		if (r.rec) {
			out.name = r.rec.name || name
			out.path = r.rec.path || ""
		}
		if (r.detailName) out.name = out.name + "-" + r.detailName
		return out
	}

	/* 主函数：rows = 整张表的行，lay = Core.detectLayout 的结果 */
	function detect(rows, lay, opts) {
		opts = opts || {}
		var coa = opts.Coa || root.WDCoa || null
		var res = {
			found: false,
			start: 0,
			cols: null,
			groups: [],
			adjustments: [],
			issues: [],
			stats: { groups: 0, lines: 0, skipped: 0, unresolved: 0, unbalanced: 0 }
		}
		if (!rows || !rows.length) return res
		var start = 0
		if (lay && typeof lay.dataEnd === "number" && lay.dataEnd >= 0) start = lay.dataEnd + 1
		else if (lay && typeof lay.dataStart === "number") start = lay.dataStart + 1
		if (start < 1) start = 1
		res.start = start
		var area = [],
			width = 0,
			i
		for (i = start; i < rows.length; i++) {
			var cells = rows[i] || []
			area.push({ idx: i, cells: cells })
			if (cells.length > width) width = cells.length
		}
		if (!area.length || width < 2) return res
		var cols = pickCols(area, width)
		if (cols.name < 0 || cols.dr < 0) return res
		res.cols = cols

		var groups = [],
			cur = null
		area.forEach(function (r) {
			var nm = txt(r.cells[cols.name])
			var dv = num(r.cells[cols.dr])
			var cv = cols.cr >= 0 ? num(r.cells[cols.cr]) : 0
			var hasDr = isNumLike(r.cells[cols.dr]) && dv !== 0
			var hasCr = cols.cr >= 0 && isNumLike(r.cells[cols.cr]) && cv !== 0
			var memo = cols.memo >= 0 ? txt(r.cells[cols.memo]) : ""
			if (!nm && !hasDr && !hasCr) {
				cur = null /* 空行 = 分组分隔 */
				return
			}
			if (nm && TOTAL_RE.test(nm)) {
				cur = null
				return
			}
			if (!nm) return /* 只有金额没有科目的行忽略 */
			var dir = dirOf(r.cells[cols.dir])
			var amount = 0
			if (hasDr && hasCr) {
				if (dir === "贷") amount = cv
				else {
					amount = dv
					dir = "借"
				}
			} else if (hasDr) {
				amount = dv
				if (!dir || dir === "平") dir = "借"
			} else if (hasCr) {
				amount = cv
				if (!dir || dir === "平") dir = "贷"
			} else {
				amount = 0
				if (!dir || dir === "平") dir = "借"
			}
			var rv = resolveName(coa, nm)
			var line = {
				rowIdx: r.idx,
				srcName: nm,
				code: rv.code,
				name: rv.ok ? rv.name : nm,
				path: rv.path,
				how: rv.how,
				dir: dir,
				amount: r2(amount),
				memo: memo,
				resolved: rv.ok
			}
			if (!cur) {
				cur = { no: groups.length + 1, title: memo, rowIdx: r.idx, lines: [] }
				groups.push(cur)
			}
			if (!cur.title && memo) cur.title = memo
			cur.lines.push(line)
		})

		var Paste = root.WDPaste || null
		var stamp = Date.now()
		groups.forEach(function (g, gi) {
			var sumDr = 0,
				sumCr = 0,
				zero = true,
				unres = 0
			g.lines.forEach(function (l) {
				if (l.dir === "贷") sumCr += l.amount
				else sumDr += l.amount
				if (l.amount !== 0) zero = false
				if (!l.resolved) unres++
			})
			g.sumDr = r2(sumDr)
			g.sumCr = r2(sumCr)
			g.diff = r2(sumDr - sumCr)
			g.balanced = Math.abs(g.diff) < 0.005
			g.unresolved = unres
			g.blank = zero
			g.skip = zero /* 全是 0 的空模板不导入 */
			if (!g.title) {
				var auto = ""
				if (Paste && Paste.autoMemo) {
					try {
						auto = Paste.autoMemo(g.lines) || ""
					} catch (e) {}
				}
				g.title = auto || "底稿自带调整 " + (gi + 1)
			}
			if (g.skip) {
				res.stats.skipped++
				return
			}
			res.stats.groups++
			res.stats.lines += g.lines.length
			res.stats.unresolved += unres
			if (!g.balanced) res.stats.unbalanced++
			if (unres) {
				res.issues.push({
					level: "warn",
					tag: "底稿分录",
					text:
						"底稿第 " +
						(g.rowIdx + 1) +
						" 行起的「" +
						g.title +
						"」有 " +
						unres +
						" 行科目没认出来，导入后请在卡片里选一下科目"
				})
			}
			if (!g.balanced) {
				res.issues.push({
					level: "warn",
					tag: "底稿分录",
					text: "底稿第 " + (g.rowIdx + 1) + " 行起的「" + g.title + "」借贷不相等，差 " + g.diff.toFixed(2)
				})
			}
			res.adjustments.push({
				id: "s" + stamp + "-" + (gi + 1),
				title: g.title,
				note: "底稿自带（第 " + (g.rowIdx + 1) + " 行）",
				lines: g.lines.map(function (l) {
					return { code: l.code, name: l.path || l.name, dir: l.dir, amount: l.amount, memo: l.memo || "" }
				})
			})
		})
		res.groups = groups
		res.found = res.adjustments.length > 0
		return res
	}

	/* 有些底稿会把「资产 / 负债 / 所有者权益」的正确答案写在表头旁边，
	   拿来自动核对，同时把它从表名 / 期间 / 单位里洗掉。 */
	var T_LABEL = [
		{ key: "asset", re: /资产/ },
		{ key: "liab", re: /负债/ },
		{ key: "equity", re: /(所有者权益|股东权益|权益)/ }
	]

	function targets(rows, lay) {
		var out = { asset: null, liab: null, equity: null, cells: [] }
		if (!rows || !rows.length) return out
		var end = lay && typeof lay.dataStart === "number" ? Math.min(lay.dataStart, rows.length) : Math.min(6, rows.length)
		for (var i = 0; i < end; i++) {
			var cells = rows[i] || []
			for (var c = 0; c < cells.length; c++) {
				var s = txt(cells[c])
				if (!s || isNumLike(s) || s.length > 8) continue
				var hit = null
				T_LABEL.forEach(function (t) {
					if (!hit && t.re.test(s)) hit = t.key
				})
				if (!hit) continue
				if (hit === "liab" && /资产/.test(s)) hit = "liab"
				for (var k = c + 1; k < cells.length && k <= c + 3; k++) {
					var v = cells[k]
					if (!isNumLike(v)) continue
					var n = num(v)
					if (!n) continue
					if (out[hit] === null) {
						out[hit] = r2(n)
						out.cells.push({ row: i, col: k, label: s, value: r2(n) })
					}
					break
				}
			}
		}
		out.has = out.asset !== null || out.liab !== null || out.equity !== null
		return out
	}

	/* 把表头里混进来的金额 / 标签洗掉，避免污染表名和导出文件名 */
	function cleanMeta(meta) {
		var out = { title: "", period: "", entity: "" }
		var keys = ["title", "period", "entity"]
		keys.forEach(function (k) {
			var s = txt(meta && meta[k])
			if (!s) {
				out[k] = ""
				return
			}
			s = s.replace(/(资产|负债|所有者权益|股东权益|权益|合计|差额)\s*[:：]?\s*-?[\d,]+(\.\d+)?/g, " ")
			s = s.replace(/(^|\s)-?\d[\d,]*(\.\d+)?(?=\s|$)/g, " ")
			s = s.replace(/\s{2,}/g, " ").trim()
			out[k] = s
		})
		return out
	}

	var API = { detect: detect, targets: targets, cleanMeta: cleanMeta, num: num, txt: txt }
	root.WDEntries = API
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)
