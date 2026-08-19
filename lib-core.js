/* ============================================================
 * lib-core.js — 科目余额表识别 + 调整引擎 + 平衡校验
 * 无任何第三方依赖；可在浏览器与 node 下同时运行
 * ============================================================ */
;(function (root) {
	"use strict"

	var CAT = {
		ASSET: "资产",
		LIAB: "负债",
		EQUITY: "所有者权益",
		REV: "收入",
		EXP: "成本费用",
		NONE: "不计入",
	}
	var CAT_LIST = [CAT.ASSET, CAT.LIAB, CAT.EQUITY, CAT.REV, CAT.EXP, CAT.NONE]
	var R2 = function (n) {
		return Math.round((n + Number.EPSILON) * 100) / 100
	}

	/* ---------------- 基础工具 ---------------- */
	function txt(v) {
		if (v === null || v === undefined) return ""
		return String(v).replace(/\s+/g, " ").trim()
	}
	function normDir(v) {
		var s = txt(v)
		if (!s) return "平"
		if (/^(借|借方|dr|debit|d)$/i.test(s) || s.indexOf("借") >= 0) return "借"
		if (/^(贷|贷方|cr|credit|c)$/i.test(s) || s.indexOf("贷") >= 0) return "贷"
		return "平"
	}
	function num(v) {
		if (typeof v === "number") return isFinite(v) ? v : 0
		var s = txt(v)
		if (!s) return 0
		var neg = /^\(.*\)$/.test(s) || /^-/.test(s)
		var c = s.replace(/[()￥＄$,\s、]/g, "").replace(/^-/, "")
		if (!/^\d*\.?\d+(e[+-]?\d+)?$/i.test(c)) return 0
		var x = parseFloat(c)
		if (!isFinite(x)) return 0
		return neg ? -x : x
	}
	function colName(i) {
		var s = ""
		i = i + 1
		while (i > 0) {
			var m = (i - 1) % 26
			s = String.fromCharCode(65 + m) + s
			i = Math.floor((i - 1) / 26)
		}
		return s
	}
	function fmtAmt(n, dp) {
		if (n === null || n === undefined || isNaN(n)) return ""
		var d = dp === undefined ? 2 : dp
		var s = Math.abs(n).toFixed(d)
		var parts = s.split(".")
		parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",")
		return (n < 0 ? "-" : "") + parts.join(".")
	}

	/* ---------------- 表头定位 ---------------- */
	function detectLayout(rows) {
		var headerRow = -1,
			codeCol = -1
		var limit = Math.min(rows.length, 30)
		for (var r = 0; r < limit && headerRow < 0; r++) {
			var row = rows[r] || []
			for (var c = 0; c < row.length; c++) {
				var t = txt(row[c])
				if (/^科目(编号|代码|编码|号)?$/.test(t) || /^(科目代码|科目编码|科目编号|账户编号|账号)$/.test(t)) {
					headerRow = r
					codeCol = c
					break
				}
			}
		}
		if (headerRow < 0) {
			// 降级：找含“科目名称”的行
			for (var r2 = 0; r2 < limit && headerRow < 0; r2++) {
				var row2 = rows[r2] || []
				for (var c2 = 0; c2 < row2.length; c2++) {
					if (/科目名称|账户名称/.test(txt(row2[c2]))) {
						headerRow = r2
						break
					}
				}
			}
		}
		if (headerRow < 0) return null

		var width = 0
		for (var i = 0; i < rows.length; i++) width = Math.max(width, (rows[i] || []).length)

		// 两行表头：组标题（含合并单元格）+ 子标题
		function fill(rowIdx) {
			var out = [],
				last = ""
			var row = rows[rowIdx] || []
			for (var c = 0; c < width; c++) {
				var t = txt(row[c])
				if (t) last = t
				out[c] = t || last
			}
			return out
		}
		function raw(rowIdx) {
			var out = [],
				row = rows[rowIdx] || []
			for (var c = 0; c < width; c++) out[c] = txt(row[c])
			return out
		}
		var g = fill(headerRow),
			s = raw(headerRow + 1)
		// 判断下一行是否子标题行
		var subCount = 0
		for (var c3 = 0; c3 < width; c3++) if (/方向|金额|借方|贷方|期初|期末|余额/.test(s[c3])) subCount++
		var twoRow = subCount >= 2
		var titles = []
		for (var c4 = 0; c4 < width; c4++) titles[c4] = (g[c4] || "") + (twoRow ? s[c4] || "" : "")

		var map = {
			code: codeCol >= 0 ? codeCol : -1,
			name: -1,
			openDir: -1,
			openAmt: -1,
			openDr: -1,
			openCr: -1,
			dr: -1,
			cr: -1,
			cumDr: -1,
			cumCr: -1,
			perDr: -1,
			perCr: -1,
			endDir: -1,
			endAmt: -1,
			endDr: -1,
			endCr: -1,
		}
		function isOpen(t) {
			return /期初|年初|上期末|年开始/.test(t)
		}
		function isEnd(t) {
			return /期末|余额|结存/.test(t) && !/期初|年初/.test(t)
		}
		function isPeriod(t) {
			return /本期|本年|本月|发生|累计/.test(t)
		}
		var cumPref = -1
		for (var c5 = 0; c5 < width; c5++) {
			var t5 = titles[c5]
			if (!t5) continue
			if (map.name < 0 && /科目名称|账户名称|^名称$/.test(t5)) {
				map.name = c5
				continue
			}
			var hasDir = /方向/.test(t5),
				hasAmt = /金额/.test(t5),
				hasDr = /借方|借额/.test(t5),
				hasCr = /贷方|贷额/.test(t5)
			if (isOpen(t5)) {
				if (hasDir && map.openDir < 0) map.openDir = c5
				else if (hasAmt && map.openAmt < 0) map.openAmt = c5
				else if (hasDr && map.openDr < 0) map.openDr = c5
				else if (hasCr && map.openCr < 0) map.openCr = c5
			} else if (isEnd(t5) && !isPeriod(t5)) {
				if (hasDir && map.endDir < 0) map.endDir = c5
				else if (hasAmt && map.endAmt < 0) map.endAmt = c5
				else if (hasDr && map.endDr < 0) map.endDr = c5
				else if (hasCr && map.endCr < 0) map.endCr = c5
			} else if (isPeriod(t5)) {
				/* 区分「本期发生」与「累计发生」：月报用本期，季/年报用累计 */
				var pref = /本年|累计/.test(t5) ? 2 : 1
				cumPref = cumPref
				if (hasDr) {
					if (pref === 2) {
						if (map.cumDr < 0) map.cumDr = c5
					} else if (map.perDr < 0) map.perDr = c5
				} else if (hasCr) {
					if (pref === 2) {
						if (map.cumCr < 0) map.cumCr = c5
					} else if (map.perCr < 0) map.perCr = c5
				}
			}
		}
		map.dr = map.cumDr >= 0 ? map.cumDr : map.perDr
		map.cr = map.cumCr >= 0 ? map.cumCr : map.perCr
		if (map.perDr < 0) map.perDr = map.dr
		if (map.perCr < 0) map.perCr = map.cr
		/* 有些导出表根本没有余额列，需要用「期初 ± 本期」推导 */
		var hasEnd =
			map.endDir >= 0 || map.endAmt >= 0 || map.endDr >= 0 || map.endCr >= 0
		if (map.name < 0 && map.code >= 0) map.name = map.code + 1

		// 数据行起止
		var dataStart = headerRow + (twoRow ? 2 : 1)
		var dataEnd = dataStart - 1,
			blank = 0
		for (var r3 = dataStart; r3 < rows.length; r3++) {
			var rr = rows[r3] || []
			var hasCode = txt(rr[map.code]) !== "",
				hasName = map.name >= 0 && txt(rr[map.name]) !== ""
			if (!hasCode && !hasName) {
				blank++
				if (blank >= 2) break
				continue
			}
			blank = 0
			dataEnd = r3
		}
		var meta = { title: "", period: "", entity: "" }
		for (var r4 = 0; r4 < headerRow; r4++) {
			var line = (rows[r4] || [])
				.map(txt)
				.filter(function (x) {
					return x
				})
				.join(" ")
			if (!line) continue
			if (!meta.title) meta.title = line
			else if (!meta.period && /\d{4}|年|月|--|~|至/.test(line)) meta.period = line
			else if (!meta.entity) meta.entity = line
		}
		return { headerRow: headerRow, twoRow: twoRow, dataStart: dataStart, dataEnd: dataEnd, cols: map, titles: titles, width: width, meta: meta, hasEnd: hasEnd, derivedEnd: !hasEnd }
	}

	/* ---------------- 科目属性自动判定 ---------------- */
	function autoCategory(code, name) {
		var c = txt(code),
			n = txt(name)
		if (/合计|总计|小计/.test(c) || /^(合计|总计|小计)$/.test(n)) return CAT.NONE
		var d = c.charAt(0)
		if (d === "1") return CAT.ASSET
		if (d === "2") return CAT.LIAB
		if (d === "3") return CAT.ASSET
		if (d === "4") return CAT.EQUITY
		if (d === "5") return CAT.ASSET
		if (d === "6") {
			var p2 = c.slice(0, 2)
			if (["64", "65", "66", "67", "68", "69"].indexOf(p2) >= 0) return CAT.EXP
			if (["60", "61", "62", "63"].indexOf(p2) >= 0) return CAT.REV
		}
		// 无编码时按名称
		if (/收入|收益/.test(n)) return CAT.REV
		if (/成本|费用|支出|税金及附加|损失|所得税/.test(n)) return CAT.EXP
		if (/应付|预收|应交|应付款|借款|负债/.test(n)) return CAT.LIAB
		if (/存款|应收|预付|存货|固定资产|现金|材料|资产/.test(n)) return CAT.ASSET
		if (/资本|盈余|储备|利润|权益/.test(n)) return CAT.EQUITY
		return CAT.NONE
	}
	function naturalDir(cat) {
		return cat === CAT.ASSET || cat === CAT.EXP ? "借" : "贷"
	}
	function isContraName(name) {
		return /准备|累计折旧|累计摊销|减值|折旧|摊销|损失/.test(txt(name))
	}
	function isProfitClose(code, name) {
		var c = txt(code),
			n = txt(name)
		return /^4103/.test(c) || /^4104/.test(c) || /本年利润|利润分配|未分配利润/.test(n)
	}

	/* ---------------- 构建科目表 ---------------- */
	function buildAccounts(rows, layout) {
		var m = layout.cols,
			list = []
		for (var r = layout.dataStart; r <= layout.dataEnd; r++) {
			var row = rows[r] || []
			var code = txt(row[m.code]),
				name = m.name >= 0 ? txt(row[m.name]) : ""
			if (!code && !name) continue
			var openDir, openAmt
			if (m.openDir >= 0) {
				openDir = normDir(row[m.openDir])
				openAmt = num(row[m.openAmt])
			} else {
				var od = num(row[m.openDr]),
					oc = num(row[m.openCr])
				openDir = od !== 0 ? "借" : oc !== 0 ? "贷" : "平"
				openAmt = od !== 0 ? od : oc
			}
			var curDr = m.dr >= 0 ? num(row[m.dr]) : 0
			var curCr = m.cr >= 0 ? num(row[m.cr]) : 0
			var perDr = m.perDr >= 0 ? num(row[m.perDr]) : curDr
			var perCr = m.perCr >= 0 ? num(row[m.perCr]) : curCr
			var endDir,
				endAmt,
				endDerived = false
			if (m.endDir >= 0) {
				endDir = normDir(row[m.endDir])
				endAmt = num(row[m.endAmt])
			} else if (m.endDr >= 0 || m.endCr >= 0) {
				var ed = num(row[m.endDr]),
					ec = num(row[m.endCr])
				endDir = ed !== 0 ? "借" : ec !== 0 ? "贷" : "平"
				endAmt = ed !== 0 ? ed : ec
			} else {
				/* 导出表没有余额列：期末 = 期初 ± 本期发生（保持方向不变） */
				var so = (openDir === "贷" ? -1 : 1) * openAmt
				var se = R2(so + curDr - curCr)
				endDerived = true
				endDir = Math.abs(se) < 0.005 ? "平" : se > 0 ? "借" : "贷"
				endAmt = Math.abs(se)
			}
			var isTotal = /^(合计|总计|小计)$/.test(code) || /^(合计|总计|小计)$/.test(name) || (!/\d/.test(code) && /合计/.test(code + name))
			var cat = isTotal ? CAT.NONE : autoCategory(code, name)
			list.push({
				key: "a" + list.length,
				rowIdx: r,
				code: code,
				name: name,
				openDir: openDir,
				openAmt: openAmt,
				dr: curDr,
				cr: curCr,
				perDr: perDr,
				perCr: perCr,
				endDir: endDir,
				endAmt: endAmt,
				endDerived: endDerived,
				isZero:
					!isTotal &&
					Math.abs(openAmt) < 0.005 &&
					Math.abs(curDr) < 0.005 &&
					Math.abs(curCr) < 0.005 &&
					Math.abs(endAmt) < 0.005,
				cat: cat,
				catAuto: cat,
				basis: "auto",
				isTotal: isTotal,
				contra: isContraName(name),
				profitClose: isProfitClose(code, name),
			})
		}
		// 父子关系（按科目编码前缀）
		var byCode = {}
		list.forEach(function (a) {
			if (a.code && /\d/.test(a.code) && byCode[a.code] === undefined) byCode[a.code] = a
		})
		list.forEach(function (a) {
			a.hasChildren = false
			a.parentKey = null
			a.level = 1
		})
		list.forEach(function (a) {
			if (!a.code || !/\d/.test(a.code)) return
			var best = null
			for (var code in byCode) {
				if (code.length < a.code.length && a.code.slice(0, code.length) === code) {
					if (!best || code.length > best.length) best = code
				}
			}
			if (best) {
				a.parentKey = byCode[best].key
				byCode[best].hasChildren = true
			}
		})
		var keyMap = {}
		list.forEach(function (a) {
			keyMap[a.key] = a
		})
		list.forEach(function (a) {
			var lv = 1,
				p = a.parentKey,
				g = 0
			while (p && g++ < 20) {
				lv++
				p = keyMap[p].parentKey
			}
			a.level = lv
			var top = a,
				g2 = 0
			while (top.parentKey && g2++ < 20) top = keyMap[top.parentKey]
			a.topKey = top.key
		})
		return list
	}

	/* ---------------- 取数口径 ---------------- */
	function baseOf(a, mode, rt) {
		var nat = naturalDir(a.cat === CAT.NONE ? CAT.ASSET : a.cat)
		var basis = a.basis && a.basis !== "auto" ? a.basis : autoBasis(a, mode, rt)
		if (basis === "cum") {
			return { dir: nat, amt: nat === "借" ? a.dr : a.cr, basis: "cum" }
		}
		if (basis === "per") {
			var pd = a.perDr === undefined ? a.dr : a.perDr
			var pc = a.perCr === undefined ? a.cr : a.perCr
			return { dir: nat, amt: nat === "借" ? pd : pc, basis: "per" }
		}
		if (basis === "open") {
			return { dir: a.openDir === "平" ? nat : a.openDir, amt: a.openAmt, basis: "open" }
		}
		if (basis === "zero") return { dir: nat, amt: 0, basis: "zero" }
		return { dir: a.endDir === "平" ? nat : a.endDir, amt: a.endAmt, basis: "end" }
	}
	function autoBasis(a, mode, rt) {
		var r = rt || "quarter"
		if (mode === "quarter") {
			if (a.cat === CAT.REV || a.cat === CAT.EXP)
				return r === "month" ? "per" : "cum"
			if (a.cat === CAT.EQUITY && a.profitClose) return "open"
		}
		return "end"
	}
	var BASIS_LABEL = { end: "期末余额", cum: "本年累计发生额", per: "本期发生额", open: "期初余额", zero: "不取数(0)" }

	/* ---------------- 核心计算 ---------------- */
	function compute(model) {
		var opts = model.options || {}
		var mode = opts.mode || "quarter"
		// pres 展示口径：net=按一级科目净额分类（默认）| gross=明细逐行方向重分类 | raw=严格按科目属性
		var pres = opts.pres || (opts.netByParent ? "net" : opts.reclass === false ? "raw" : "net")
		var reclass = pres !== "raw"
		var netByParent = pres === "net"
		/* 报表类型：month 月报 | quarter 季报 | annual 半年报 / 年报（口径相同，需明细）*/
		var rt = opts.reportType || "quarter"
		if (["month", "quarter", "annual"].indexOf(rt) < 0) rt = "quarter"
		var accounts = (model.accounts || []).slice()
		var adjustments = model.adjustments || []
		var keyMap = {},
			byCode = {}
		accounts.forEach(function (a) {
			keyMap[a.key] = a
			if (a.code && byCode[a.code] === undefined) byCode[a.code] = a
		})

		// 1) 汇总调整
		var byKey = {},
			issues = [],
			adjInfo = [],
			virtuals = []
		/* 调整用到了底稿里没有的科目（新科目 / 自定义明细 / 其他流动资产等）：
		 * 自动补一行基数 0 的「新增」科目，保证金额不会被默默丢弃。*/
		function ensureAcc(ln, no, title) {
			if (ln.key && keyMap[ln.key]) return ln.key
			var code = txt(ln.code)
			if (code && byCode[code]) return byCode[code].key
			var name = txt(ln.name) || code
			var vcode = code || name
			if (!vcode) return null
			var cat = autoCategory(vcode, name)
			var parent = null
			for (var pc in byCode) {
				if (!pc || pc === vcode || !/\d/.test(pc)) continue
				if (vcode.indexOf(pc) === 0 && pc.length < vcode.length) {
					if (!parent || pc.length > parent.code.length) parent = byCode[pc]
				}
			}
			/* 月报 / 季报按一级二级列示：底稿里没有的明细直接并入已有的最近上级行，不另开新行 */
			if (parent && rt !== "annual") {
				issues.push({
					level: "warn",
					tag: "并入上级",
					text: "调整 #" + no + "「" + title + "」用到的科目「" + vcode + " " + name + "」不在导入的底稿里，" + (rt === "month" ? "月报" : "季报") + "口径已并入上级「" + parent.code + " " + parent.name + "」（改成年报 / 半年报口径会单独列一行）",
					key: parent.key
				})
				return parent.key
			}
			var nat = naturalDir(cat === CAT.NONE ? CAT.ASSET : cat)
			var va = {
				key: "v" + virtuals.length,
				code: vcode,
				name: name,
				openDir: nat,
				openAmt: 0,
				dr: 0,
				cr: 0,
				perDr: 0,
				perCr: 0,
				endDir: nat,
				endAmt: 0,
				cat: cat,
				catAuto: cat,
				basis: "zero",
				isTotal: false,
				contra: isContraName(name),
				profitClose: isProfitClose(vcode, name),
				hasChildren: false,
				parentKey: null,
				level: 1,
				topKey: parent ? parent.topKey || parent.key : null,
				virtual: true,
				virtualParent: parent ? parent.code + " " + parent.name : "",
				isZero: true,
			}
			if (!va.topKey) va.topKey = va.key
			accounts.push(va)
			virtuals.push(va)
			keyMap[va.key] = va
			byCode[vcode] = va
			issues.push({
				level: "warn",
				tag: "新增科目",
				text:
					"调整 #" +
					no +
					"「" +
					title +
					"」用到的科目「" +
					vcode +
					" " +
					name +
					"」不在导入的底稿里，已按基数 0 新增一行（类别：" +
					cat +
					(parent ? "，并入「" + parent.code + " " + parent.name + "」净额" : "") +
					"）",
				key: va.key,
			})
			return va.key
		}
		adjustments.forEach(function (adj, idx) {
			var no = idx + 1
			var sumDr = 0,
				sumCr = 0,
				lines = adj.lines || []
			/* 每一行最后算到哪一行（含季报口径并入上级、年报新增行），
			 * 回写给导出用，避免导出里误报「未选科目」 */
			var lineKeys = []
			lines.forEach(function (ln, li) {
				var amt = num(ln.amount)
				if (ln.dir === "贷") sumCr += amt
				else sumDr += amt
				var lk = ensureAcc(ln, no, adj.title || "未命名")
				lineKeys[li] = lk && keyMap[lk] ? lk : null
				if (!lk || !keyMap[lk]) {
					if (amt !== 0 || txt(ln.memo))
						issues.push({ level: "error", tag: "未选科目", text: "调整 #" + no + "「" + (adj.title || "未命名") + "」有一行没有选定科目，金额 " + fmtAmt(amt) + " 将被丢弃", adjNo: no })
					return
				}
				if (amt === 0) return
				if (!byKey[lk]) byKey[lk] = { dr: 0, cr: 0, trace: [] }
				if (ln.dir === "贷") byKey[lk].cr += amt
				else byKey[lk].dr += amt
				byKey[lk].trace.push({ no: no, li: li, title: adj.title || "未命名调整", dir: ln.dir === "贷" ? "贷" : "借", amount: amt, memo: ln.memo || "" })
			})
			var diff = R2(sumDr - sumCr)
			adjInfo.push({ no: no, id: adj.id, title: adj.title || "未命名调整", note: adj.note || "", sumDr: R2(sumDr), sumCr: R2(sumCr), diff: diff, balanced: Math.abs(diff) < 0.005, lineCount: lines.length, lineKeys: lineKeys })
			if (Math.abs(diff) >= 0.005)
				issues.push({
					level: "error",
					tag: "分录不平",
					text: "调整 #" + no + "「" + (adj.title || "未命名") + "」借贷不平：借 " + fmtAmt(sumDr) + " / 贷 " + fmtAmt(sumCr) + "，差额 " + fmtAmt(diff),
					adjNo: no,
				})
			if (!lines.length) issues.push({ level: "warn", tag: "空调整", text: "调整 #" + no + " 没有任何分录行", adjNo: no })
		})

		// 2) 逐行计算
		var lineRows = accounts.map(function (a) {
			var b = baseOf(a, mode, rt)
			var adj = byKey[a.key] || { dr: 0, cr: 0, trace: [] }
			var useBase = !a.hasChildren && a.cat !== CAT.NONE
			var baseAmt = useBase ? b.amt : 0
			var adjNet = b.dir === "借" ? adj.dr - adj.cr : adj.cr - adj.dr
			var adjusted = R2(baseAmt + adjNet)
			var own = a.cat === CAT.NONE ? 0 : adjusted
			var signed = R2(b.dir === "借" ? own : -own)
			return {
				key: a.key,
				acc: a,
				baseDir: b.dir,
				baseUsed: b.basis,
				baseLabel: BASIS_LABEL[b.basis],
				baseAmt: R2(baseAmt),
				rawBaseAmt: R2(b.amt),
				adjDr: R2(adj.dr),
				adjCr: R2(adj.cr),
				adjNet: R2(adjNet),
				adjusted: adjusted,
				signed: signed,
				trace: adj.trace,
				flags: [],
			}
		})
		var rowByKey = {}
		lineRows.forEach(function (r) {
			rowByKey[r.key] = r
		})

		// 3) 父级展示（子级合计 + 本级调整）
		lineRows.forEach(function (r) {
			if (!r.acc.hasChildren) return
			var sum = 0
			lineRows.forEach(function (o) {
				var p = o.acc.parentKey,
					g = 0,
					hit = false
				while (p && g++ < 20) {
					if (p === r.key) {
						hit = true
						break
					}
					p = keyMap[p].parentKey
				}
				if (hit) sum += o.signed
			})
			sum += r.signed
			r.adjusted = R2(r.baseDir === "借" ? sum : -sum)
			r.isRollup = true
			// 父子一致性校验（导入数据）
			var childBase = 0
			lineRows.forEach(function (o) {
				if (o.acc.parentKey === r.key) {
					var bb = baseOf(o.acc, mode, rt)
					childBase += (bb.dir === "借" ? 1 : -1) * (o.acc.hasChildren ? 0 : bb.amt)
					if (o.acc.hasChildren) {
						lineRows.forEach(function (o2) {
							if (o2.acc.parentKey === o.key && !o2.acc.hasChildren) {
								var b2 = baseOf(o2.acc, mode, rt)
								childBase += (b2.dir === "借" ? 1 : -1) * b2.amt
							}
						})
					}
				}
			})
			var ownBase = (r.baseDir === "借" ? 1 : -1) * r.rawBaseAmt
			if (Math.abs(R2(childBase - ownBase)) >= 0.01 && r.acc.cat !== CAT.NONE)
				issues.push({
					level: "warn",
					tag: "父子不符",
					text: "科目「" + r.acc.code + " " + r.acc.name + "」本级余额与下级明细合计不一致（差 " + fmtAmt(R2(childBase - ownBase)) + "），请确认导出数据是否完整",
					key: r.key,
				})
		})

		// 4) 分类汇总
		function effCat(r) {
			var cat = r.acc.cat
			if (cat === CAT.NONE) return CAT.NONE
			if (!reclass || r.acc.contra) return cat
			if (cat === CAT.ASSET && r.signed < -0.004) return CAT.LIAB
			if (cat === CAT.LIAB && r.signed > 0.004) return CAT.ASSET
			return cat
		}
		var T = { asset: 0, liab: 0, equity4: 0, rev: 0, exp: 0 }
		var groups = { 资产: [], 负债: [], 所有者权益: [], 收入: [], 成本费用: [], 不计入: [] }

		if (netByParent) {
			var tops = {}
			lineRows.forEach(function (r) {
				if (r.acc.cat === CAT.NONE) return
				var tk = r.acc.topKey || r.key
				if (!tops[tk]) tops[tk] = { acc: keyMap[tk], signed: 0, rows: [] }
				tops[tk].signed += r.signed
				tops[tk].rows.push(r)
			})
			for (var tk2 in tops) {
				var gsum = R2(tops[tk2].signed),
					ga = tops[tk2].acc
				var cat = ga.cat
				if (reclass && !ga.contra) {
					if (cat === CAT.ASSET && gsum < -0.004) cat = CAT.LIAB
					else if (cat === CAT.LIAB && gsum > 0.004) cat = CAT.ASSET
				}
				var item = { label: ga.code + " " + ga.name, code: ga.code, name: ga.name, signed: gsum, rows: tops[tk2].rows }
				;(function (cat2, gacc) {
					tops[tk2].rows.forEach(function (rr2) {
						rr2.effCat = cat2
						if (rr2.acc.cat !== cat2) rr2.flags.push("重分类：" + rr2.acc.cat + " → " + cat2 + "（按一级科目「" + gacc.code + " " + gacc.name + "」净额方向）")
					})
				})(cat, ga)
				if (cat === CAT.ASSET) {
					T.asset += gsum
					groups[CAT.ASSET].push(item)
				} else if (cat === CAT.LIAB) {
					T.liab += -gsum
					groups[CAT.LIAB].push(item)
				} else if (cat === CAT.EQUITY) {
					T.equity4 += -gsum
					groups[CAT.EQUITY].push(item)
				} else if (cat === CAT.REV) {
					T.rev += -gsum
					groups[CAT.REV].push(item)
				} else if (cat === CAT.EXP) {
					T.exp += gsum
					groups[CAT.EXP].push(item)
				}
			}
		} else {
			lineRows.forEach(function (r) {
				var cat = effCat(r)
				r.effCat = cat
				if (cat === CAT.NONE) return
				var item = { label: r.acc.code + " " + r.acc.name, code: r.acc.code, name: r.acc.name, signed: r.signed, rows: [r] }
				if (cat === CAT.ASSET) {
					T.asset += r.signed
					groups[CAT.ASSET].push(item)
				} else if (cat === CAT.LIAB) {
					T.liab += -r.signed
					groups[CAT.LIAB].push(item)
				} else if (cat === CAT.EQUITY) {
					T.equity4 += -r.signed
					groups[CAT.EQUITY].push(item)
				} else if (cat === CAT.REV) {
					T.rev += -r.signed
					groups[CAT.REV].push(item)
				} else if (cat === CAT.EXP) {
					T.exp += r.signed
					groups[CAT.EXP].push(item)
				}
				if (r.acc.cat !== cat) r.flags.push("重分类：" + r.acc.cat + " → " + cat + "（余额方向与科目属性相反）")
			})
		}

		var totals = {
			asset: R2(T.asset),
			liab: R2(T.liab),
			equity4: R2(T.equity4),
			rev: R2(T.rev),
			exp: R2(T.exp),
		}
		totals.profit = R2(totals.rev - totals.exp)
		totals.equity = R2(totals.equity4 + totals.profit)
		totals.liabEquity = R2(totals.liab + totals.equity)
		totals.diff = R2(totals.asset - totals.liabEquity)
		totals.ok = Math.abs(totals.diff) < 0.005
		// 试算平衡（借/贷合计）
		var dr = 0,
			cr = 0
		lineRows.forEach(function (r) {
			if (r.acc.cat === CAT.NONE) return
			if (r.signed > 0) dr += r.signed
			else cr += -r.signed
		})
		totals.drTotal = R2(dr)
		totals.crTotal = R2(cr)
		totals.trialDiff = R2(dr - cr)

		// 5) 导入数据自身校验
		var impDr = 0,
			impCr = 0,
			happenDr = 0,
			happenCr = 0,
			openDr = 0,
			openCr = 0
		accounts.forEach(function (a) {
			if (a.cat === CAT.NONE || a.hasChildren) return
			if (a.endDir === "借") impDr += a.endAmt
			else if (a.endDir === "贷") impCr += a.endAmt
			if (a.openDir === "借") openDr += a.openAmt
			else if (a.openDir === "贷") openCr += a.openAmt
			happenDr += a.dr
			happenCr += a.cr
		})
		var imp = { endDr: R2(impDr), endCr: R2(impCr), endDiff: R2(impDr - impCr), openDr: R2(openDr), openCr: R2(openCr), openDiff: R2(openDr - openCr), hapDr: R2(happenDr), hapCr: R2(happenCr), hapDiff: R2(happenDr - happenCr) }
		if (Math.abs(imp.endDiff) >= 0.01)
			issues.push({ level: "error", tag: "导入不平", text: "导入的期末余额本身就不平：借方 " + fmtAmt(imp.endDr) + " / 贷方 " + fmtAmt(imp.endCr) + "，差额 " + fmtAmt(imp.endDiff) + "（请先排查导出数据/父子科目重复）" })
		if (Math.abs(imp.hapDiff) >= 0.01)
			issues.push({ level: "warn", tag: "发生额不平", text: "本期发生额借贷不相等：借 " + fmtAmt(imp.hapDr) + " / 贷 " + fmtAmt(imp.hapCr) + "，差 " + fmtAmt(imp.hapDiff) })

		// 6) 逐行提醒
		lineRows.forEach(function (r) {
			var a = r.acc
			if (a.cat === CAT.NONE) {
				if (r.trace.length)
					issues.push({ level: "error", tag: "调整被忽略", text: "科目「" + a.code + " " + a.name + "」被设为不计入，但它上面有 " + r.trace.length + " 条调整，这些金额不会进入合计", key: r.key })
				else if (!a.isTotal && Math.abs(a.endAmt) > 0.004 && !a.hasChildren)
					issues.push({ level: "warn", tag: "未分类", text: "科目「" + a.code + " " + a.name + "」有余额但未计入任何类别，请在清单里手动选择类别", key: r.key })
				return
			}
			if (a.hasChildren && r.trace.length) r.flags.push("注意：调整记在了父级科目，已单独计入，不会与下级重复")
			if (r.adjusted < -0.004 && !a.hasChildren) {
				r.flags.push("方向反转：按「" + r.baseDir + "」方向计算后为负数，实际已变为「" + (r.baseDir === "借" ? "贷" : "借") + "」方余额 " + fmtAmt(-r.adjusted))
				issues.push({ level: "warn", tag: "方向反转", text: "科目「" + a.code + " " + a.name + "」调整后为负数（" + fmtAmt(r.adjusted) + "），请确认方向或金额是否弄反", key: r.key })
			}
			if (!a.hasChildren && a.endDir !== "平" && a.endDir !== naturalDir(a.cat) && !a.contra) r.flags.push("方向提醒：本科目为「" + a.endDir + "」方余额（与常规方向相反），已按加" + a.endDir + "减" + (a.endDir === "借" ? "贷" : "借") + "计算")
		})

		var warnCount = 0,
			errCount = 0
		issues.forEach(function (i) {
			if (i.level === "error") errCount++
			else if (i.level === "warn") warnCount++
		})

		return {
			rows: lineRows,
			rowByKey: rowByKey,
			totals: totals,
			groups: groups,
			adjInfo: adjInfo,
			issues: issues,
			import: imp,
			mode: mode,
			reportType: rt,
			detail: rt === "annual",
			virtuals: virtuals,
			accounts: accounts,
			pres: pres,
			reclass: reclass,
			netByParent: netByParent,
			errCount: errCount,
			warnCount: warnCount,
		}
	}

	/* ---------------- 科目模糊匹配（模版/示例用） ---------------- */
	function findAccount(accounts, q) {
		var s = txt(q)
		if (!s) return null
		var i
		for (i = 0; i < accounts.length; i++) if (accounts[i].code === s) return accounts[i]
		for (i = 0; i < accounts.length; i++) if (accounts[i].name === s) return accounts[i]
		var first = s.split(/[-—–／\/]/)[0].trim()
		for (i = 0; i < accounts.length; i++) if (accounts[i].name === first) return accounts[i]
		var hit = null
		for (i = 0; i < accounts.length; i++) {
			var n = accounts[i].name
			if (!n) continue
			if (first.indexOf(n) === 0 || n.indexOf(first) === 0) {
				if (!hit || n.length > hit.name.length) hit = accounts[i]
			}
		}
		return hit
	}

	var API = {
		CAT: CAT,
		CAT_LIST: CAT_LIST,
		BASIS_LABEL: BASIS_LABEL,
		detectLayout: detectLayout,
		buildAccounts: buildAccounts,
		autoCategory: autoCategory,
		naturalDir: naturalDir,
		autoBasis: autoBasis,
		baseOf: baseOf,
		compute: compute,
		findAccount: findAccount,
		fmtAmt: fmtAmt,
		num: num,
		normDir: normDir,
		txt: txt,
		colName: colName,
		R2: R2,
	}
	root.WDCore = API
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)

/* ===== 以下是 lib-top.js 的内联副本（内容一致）：就算部署时漏上传 lib-top.js，一级汇总仍可用 ===== */
;(function (root) {
	/* WDTop：只看一级科目。把系统导出的多层明细按前 4 位编号汇总成一行，一分钱不丢。 */
	function num(v) {
		if (v == null || v === "") return 0
		if (typeof v === "number") return isFinite(v) ? v : 0
		var s = String(v).replace(/[,\s\u00a0]/g, "")
		var neg = false
		if (/^\(.*\)$/.test(s)) {
			neg = true
			s = s.replace(/^\(|\)$/g, "")
		}
		s = s.replace(/[\uff0d\u2212\u2014\u2013]/g, "-")
		var n = parseFloat(s)
		if (!isFinite(n)) return 0
		return neg ? -n : n
	}
	function r2(n) {
		return Math.round(n * 100) / 100
	}
	function t4(code) {
		var m = String(code == null ? "" : code)
			.trim()
			.match(/^(\d{4})/)
		return m ? m[1] : ""
	}
	function isTopCode(code) {
		return /^\d{4}$/.test(String(code == null ? "" : code).trim())
	}
	function dirOf(s) {
		if (Math.abs(s) < 0.005) return "平"
		return s > 0 ? "借" : "贷"
	}
	function sgn(dir, amt) {
		var a = num(amt)
		return String(dir == null ? "" : dir).indexOf("贷") >= 0 ? -a : a
	}

	/* 表头污染清理：有人会把“资产 xxx 负债 xxx”写在标题行里 */
	function cleanMeta(meta) {
		var m = meta || {}
		function clean(s) {
			var t = String(s == null ? "" : s).trim()
			t = t.replace(
				/(资产|负债|所有者权益|权益|合计|差额|检查)[：:\s]*[-\uff0d\u2212]?[\d,]+(\.\d+)?/g,
				" "
			)
			t = t.replace(/\s{2,}/g, " ").trim()
			return t
		}
		return { title: clean(m.title), period: clean(m.period), entity: clean(m.entity) }
	}

	/*
	 * rollup(accounts, {Core, Coa, reportType})
	 * 先用 Core.compute 算出每行的有向净贡献（借正贷负），再按前 4 位聚合，
	 * 这样“只看一级”不会把明细里的金额丢掉，报表仍然能平。
	 */
	function rollup(accounts, opts) {
		var o = opts || {}
		var Core = o.Core || root.WDCore
		var Coa = o.Coa || root.WDCoa
		var rt = o.reportType || "quarter"
		var list = accounts || []
		var issues = []

		var calc = null
		try {
			calc = Core.compute({
				accounts: JSON.parse(JSON.stringify(list)),
				adjustments: [],
				options: { mode: "quarter", pres: "net", reportType: rt },
				meta: {},
			})
		} catch (e) {}
		var signedBy = {}
		if (calc && calc.rows)
			calc.rows.forEach(function (r) {
				signedBy[r.key] = num(r.signed)
			})

		var order = []
		var groups = {}
		var skipped = 0
		var signedSum = 0
		list.forEach(function (a) {
			if (!a || a.isTotal) return
			var t = t4(a.code)
			if (!t) {
				if (num(a.endAmt) || num(a.dr) || num(a.cr))
					issues.push({
						level: "warn",
						tag: "未入表",
						text: "「" + (a.name || a.code || "") + "」没有科目编号，无法归到一级科目，已跳过",
					})
				skipped++
				return
			}
			var g = groups[t]
			if (!g) {
				g = groups[t] = {
					code: t,
					name: "",
					rows: [],
					signed: 0,
					open: 0,
					dr: 0,
					cr: 0,
					perDr: 0,
					perCr: 0,
				}
				order.push(t)
			}
			var s = signedBy[a.key] == null ? 0 : signedBy[a.key]
			g.signed += s
			signedSum += s
			g.rows.push({
				code: String(a.code == null ? "" : a.code),
				name: a.name || "",
				dir: a.endDir || "",
				amt: num(a.endAmt),
				signed: r2(s),
				leaf: !a.hasChildren,
				contra: !!a.contra,
			})
			/* 期初 / 本期发生只累加末级行，仅用于展示 */
			var leaf = !a.hasChildren && (!Core || !Core.CAT || a.cat !== Core.CAT.NONE)
			if (leaf) {
				g.open += sgn(a.openDir, a.openAmt)
				g.dr += num(a.dr)
				g.cr += num(a.cr)
				g.perDr += num(a.perDr)
				g.perCr += num(a.perCr)
			}
			if (String(a.code) === t && !g.name) g.name = a.name || ""
		})

		var out = []
		var merged = 0
		var fromDetail = 0
		order.forEach(function (t, i) {
			var g = groups[t]
			var rec = Coa && Coa.byCode ? Coa.byCode(t) : null
			var nm = g.name || (rec ? rec.name : "") || (g.rows[0] ? g.rows[0].name : t)
			var end = r2(g.signed)
			var detailRows = g.rows.filter(function (r) {
				return r.code !== t
			}).length
			if (g.rows.length > 1) merged++
			if (detailRows) fromDetail += detailRows
			out.push({
				key: "a" + i,
				rowIdx: i,
				code: t,
				name: nm,
				openDir: dirOf(g.open),
				openAmt: Math.abs(r2(g.open)),
				dr: r2(g.dr),
				cr: r2(g.cr),
				perDr: r2(g.perDr),
				perCr: r2(g.perCr),
				endDir: dirOf(end),
				endAmt: Math.abs(end),
				endDerived: false,
				isZero: Math.abs(end) < 0.005,
				isTotal: false,
				cat: Core && Core.autoCategory ? Core.autoCategory(t, nm) : null,
				/* 坐账准备类备抵科目不参与重分类，标记从底稿行继承 */
				contra:
					g.rows.some(function (r) {
						return r.contra
					}) || (Core && typeof Core.isContraName === "function" ? Core.isContraName(nm) : false),
				hasChildren: false,
				parentKey: null,
				topKey: null,
				srcCount: g.rows.length,
				srcDetail: detailRows,
				srcRows: g.rows,
				fromDetail: detailRows > 0,
			})
			if (g.rows.length > 1)
				issues.push({
					level: "info",
					tag: "汇总为一级",
					text:
						t +
						" " +
						nm +
						"：把 " +
						g.rows.length +
						" 行（含明细 " +
						detailRows +
						" 行）汇总为 1 行：" +
						dirOf(end) +
						" " +
						Math.abs(end).toFixed(2),
				})
		})

		return {
			accounts: out,
			issues: issues,
			stats: {
				srcRows: list.length,
				topRows: out.length,
				merged: merged,
				fromDetail: fromDetail,
				skipped: skipped,
				signedSum: r2(signedSum),
				baseTotals: calc ? calc.totals : null,
			},
		}
	}

	var API = { rollup: rollup, cleanMeta: cleanMeta, t4: t4, isTopCode: isTopCode, num: num, dirOf: dirOf }
	root.WDTop = API
})(typeof globalThis !== "undefined" ? globalThis : this)
