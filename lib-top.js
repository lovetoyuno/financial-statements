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
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)
