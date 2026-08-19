;(function () {
	"use strict"
	var Core = window.WDCore,
		Read = window.WDRead,
		Write = window.WDWrite,
		Demo = window.WDDemo,
		Coa = window.WDCoa,
		Paste = window.WDPaste
	var LS = "wd-worksheet-v1"
	var CATS = Core.CAT_LIST || [Core.CAT.ASSET, Core.CAT.LIAB, Core.CAT.EQUITY, Core.CAT.REV, Core.CAT.EXP, Core.CAT.NONE]
	var BASES = [
		["auto", "自动"],
		["end", "期末余额"],
		["cum", "本年累计发生额"],
		["per", "本期发生额"],
		["open", "期初余额"],
		["zero", "不取数(0)"],
	]
	var FIELDS = [
		["code", "科目编号"],
		["name", "科目名称"],
		["openDir", "期初方向"],
		["openAmt", "期初金额"],
		["openDr", "期初借方"],
		["openCr", "期初贷方"],
		["dr", "本期借方"],
		["cr", "本期贷方"],
		["endDir", "余额方向"],
		["endAmt", "余额金额"],
		["endDr", "期末借方"],
		["endCr", "期末贷方"],
	]

	var ST = {
		accounts: [],
		adjustments: [],
		meta: { title: "", period: "", entity: "" },
		options: { mode: "quarter", pres: "net", reportType: "quarter" },
		src: null,
		calc: null,
		flt: { q: "", onlyAdj: false, onlyFlag: false },
	}
	window.__ST = ST

	/* ---------------- 工具 ---------------- */
	function $(id) {
		return document.getElementById(id)
	}
	function mk(tag, cls, html) {
		var e = document.createElement(tag)
		if (cls) e.className = cls
		if (html != null) e.innerHTML = html
		return e
	}
	function esc(s) {
		return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
	}
	function fmt(v) {
		return Core.fmtAmt(v)
	}
	function fmtW(v) {
		var w = Math.round(Core.num(v) / 10000)
		return w.toLocaleString("zh-CN")
	}
	function uid() {
		return "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
	}
	var tt
	function toast(msg, bad) {
		var t = $("toast")
		t.textContent = msg
		t.className = "toast on" + (bad ? " bad" : "")
		clearTimeout(tt)
		tt = setTimeout(function () {
			t.className = "toast" + (bad ? " bad" : "")
		}, bad ? 4200 : 2400)
	}
	function colLetter(i) {
		return Core.colName ? Core.colName(i) : String(i)
	}

	/* ---------------- 本机存档 ---------------- */
	var saveT
	function save() {
		clearTimeout(saveT)
		saveT = setTimeout(function () {
			try {
				localStorage.setItem(LS, JSON.stringify(dump()))
			} catch (e) {}
		}, 400)
	}
	function dump() {
		return {
			v: 1,
			savedAt: new Date().toISOString(),
			meta: ST.meta,
			options: ST.options,
			accounts: ST.accounts,
			adjustments: ST.adjustments,
			srcName: ST.src ? ST.src.name : "",
		}
	}
	function restore(o, quiet) {
		if (!o || !o.accounts || !o.accounts.length) return false
		ST.accounts = o.accounts
		ST.adjustments = o.adjustments || []
		ST.meta = o.meta || { title: "", period: "", entity: "" }
		ST.options = o.options || { mode: "quarter", pres: "net" }
		ST.src = { name: o.srcName || "存档", kind: "json", rows: null, layout: null }
		$("mTitle").value = ST.meta.title || ""
		$("mPeriod").value = ST.meta.period || ""
		$("mEntity").value = ST.meta.entity || ""
		if (!ST.options.reportType) ST.options.reportType = "quarter"
		$("selMode").value = ST.options.mode || "quarter"
		$("selPres").value = ST.options.pres || "net"
		applyReport()
		$("impInfo").classList.remove("hide")
		$("impText").innerHTML = "已从存档恢复：<b>" + esc(ST.src.name) + "</b>，共 " + ST.accounts.length + " 个科目、" + ST.adjustments.length + " 条调整。" + (o.savedAt ? "存档时间 " + esc(o.savedAt.replace("T", " ").slice(0, 16)) : "")
		$("mapGrid").innerHTML = '<div class="muted small">存档不包含原始文件，列映射不可调；需要重新映射请重新导入原文件。</div>'
		recompute()
		if (!quiet) toast("已恢复存档")
		return true
	}

	/* ---------------- 导入 ---------------- */
	function pickSheet(wb) {
		var best = null
		;(wb.sheets || []).forEach(function (s) {
			if (!best || (s.rows || []).length > (best.rows || []).length) best = s
		})
		return best
	}
	async function importFile(file) {
		try {
			var buf = new Uint8Array(await file.arrayBuffer())
			var wb = await Read.readWorkbook(buf, file.name)
			var sh = pickSheet(wb)
			if (!sh || !sh.rows || !sh.rows.length) throw new Error("文件里没有读到任何数据行")
			var layout = Core.detectLayout(sh.rows)
			if (!layout) throw new Error("没识别出表头（需要包含「科目编号 / 科目名称 / 方向 / 金额」这类表头）")
			ST.src = { name: file.name, kind: wb.kind, rows: sh.rows, layout: layout, sheet: sh.name }
			var mRaw = { title: layout.meta.title || "科目余额表", period: layout.meta.period || "", entity: layout.meta.entity || "" }
			if (window.WDEntries && window.WDEntries.cleanMeta) {
				var mc = window.WDEntries.cleanMeta(mRaw)
				mRaw = { title: mc.title || "科目余额表", period: mc.period || "", entity: mc.entity || "" }
			}
			ST.meta = mRaw
			ST.targets = window.WDEntries && window.WDEntries.targets ? window.WDEntries.targets(sh.rows, layout) : null
			var rawAccs = Core.buildAccounts(sh.rows, layout)
			ST.rawAccounts = rawAccs
			var rolled = topMod().rollup(rawAccs, {
				Core: Core,
				Coa: window.WDCoa,
				reportType: (ST.options && ST.options.reportType) || "quarter",
			})
			ST.accounts = rolled.accounts
			ST.rollup = rolled
			ST.rollupRT = (ST.options && ST.options.reportType) || "quarter"
			if (!ST.accounts.length) throw new Error("识别到表头但没有数据行，请检查数据起始行")
			var dropped = 0
			if (ST.adjustments.length) {
				var n = ST.adjustments.length
				var clear = true
				try {
					clear = window.confirm(
						"当前工作区里已经有 " +
							n +
							" 条调整（针对上一份底稿的）。\n\n" +
							"确定：清空这些调整，只导入新底稿（推荐）\n" +
							"取消：保留这些调整，并按科目编号重新匹配到新底稿"
					)
				} catch (e) {}
				if (clear) {
					ST.adjustments = []
					dropped = n
					pasteRes = null
					if ($("pasteText")) $("pasteText").value = ""
					renderPaste()
				} else {
					syncAdjKeys()
				}
			}
			var brought = 0
			$("mTitle").value = ST.meta.title
			$("mPeriod").value = ST.meta.period
			$("mEntity").value = ST.meta.entity
			$("impInfo").classList.remove("hide")
			renderImport()
			renderMapping()
			recompute()
			toast(
				"已导入 " +
					ST.accounts.length +
					" 个科目" +
					(dropped ? "，已清空上一份底稿的 " + dropped + " 条调整" : "") +
					(brought ? "，并读入底稿自带的 " + brought + " 条调整" : "") +
					(!dropped && !brought && ST.adjustments.length ? "，已保留并重新匹配 " + ST.adjustments.length + " 条调整" : "")
			)
			checkTargets()
			return true
		} catch (e) {
			toast("导入失败：" + (e && e.message ? e.message : e), true)
			return false
		}
	}
	/* 有些底稿会把「资产 / 负债 / 所有者权益」的正确数写在表头旁边，导入后自动核对一次 */
	function checkTargets() {
		var t = ST.targets
		if (!t || !t.has || !ST.calc) return
		var T = ST.calc.totals
		var pairs = [
			["资产", t.asset, T.asset],
			["负债", t.liab, T.liab],
			["所有者权益", t.equity, T.equity]
		].filter(function (p) {
			return p[1] !== null && p[1] !== undefined
		})
		if (!pairs.length) return
		var bad = pairs.filter(function (p) {
			return Math.abs(p[1] - p[2]) > 0.5
		})
		if (!bad.length) {
			toast(
				"和底稿表头写着的数完全一致：" +
					pairs
						.map(function (p) {
							return p[0] + " " + fmt(p[1])
						})
						.join("，")
			)
			return
		}
		toast(
			"和底稿表头写着的数对不上：" +
				bad
					.map(function (p) {
						return p[0] + " 差 " + fmt(p[2] - p[1])
					})
					.join("，") +
				"（可能还有调整没录进来）",
			true
		)
	}
	function renderImport() {
		var s = ST.src,
			L = s.layout,
			k = { xls: "Excel 97-2003 (.xls)", xlsx: "Excel (.xlsx)", html: "网页式导出表", sml: "XML 表格", csv: "CSV / 文本" }[s.kind] || s.kind
		var used = []
		FIELDS.forEach(function (f) {
			var i = L.cols[f[0]]
			if (i != null && i >= 0) used.push(f[1] + "=" + colLetter(i) + "列")
		})
		$("impText").innerHTML =
			"文件：<b>" +
			esc(s.name) +
			"</b>（" +
			esc(k) +
			(s.sheet ? "，工作表「" + esc(s.sheet) + "」" : "") +
			"），共读到 " +
			s.rows.length +
			" 行；表头在第 " +
			(L.headerRow + 1) +
			" 行，数据行 " +
			(L.dataStart + 1) +
			" – " +
			(L.dataEnd + 1) +
			" 行，识别出 <b>" +
			ST.accounts.length +
			"</b> 个科目。<br>列映射：" +
			esc(used.join("、"))
	}
	function renderMapping() {
		var L = ST.src.layout,
			row = ST.src.rows[L.headerRow] || [],
			w = ST.src.rows.reduce(function (m, r) {
				return Math.max(m, r.length)
			}, 0)
		var g = $("mapGrid")
		g.innerHTML = ""
		FIELDS.forEach(function (f) {
			var box = mk("div", "fld")
			box.appendChild(mk("label", null, f[1]))
			var sel = mk("select")
			var o0 = mk("option", null, "— 不使用 —")
			o0.value = "-1"
			sel.appendChild(o0)
			for (var i = 0; i < w; i++) {
				var t = Core.txt(row[i] || "").slice(0, 10)
				var o = mk("option", null, colLetter(i) + "列" + (t ? "：" + esc(t) : ""))
				o.value = String(i)
				sel.appendChild(o)
			}
			sel.value = String(L.cols[f[0]] == null ? -1 : L.cols[f[0]])
			sel.onchange = function () {
				L.cols[f[0]] = parseInt(sel.value, 10)
				ST.accounts = Core.buildAccounts(ST.src.rows, L)
				syncAdjKeys()
				renderImport()
				recompute()
			}
			box.appendChild(sel)
			g.appendChild(box)
		})
		var b1 = mk("div", "fld")
		b1.appendChild(mk("label", null, "数据起始行（表中行号）"))
		var i1 = mk("input")
		i1.type = "number"
		i1.value = L.dataStart + 1
		i1.min = 1
		var b2 = mk("div", "fld")
		b2.appendChild(mk("label", null, "数据结束行"))
		var i2 = mk("input")
		i2.type = "number"
		i2.value = L.dataEnd + 1
		i2.min = 1
		function reRange() {
			L.dataStart = Math.max(0, parseInt(i1.value, 10) - 1)
			L.dataEnd = Math.max(L.dataStart, parseInt(i2.value, 10) - 1)
			ST.accounts = Core.buildAccounts(ST.src.rows, L)
			syncAdjKeys()
			renderImport()
			recompute()
		}
		i1.onchange = reRange
		i2.onchange = reRange
		b1.appendChild(i1)
		b2.appendChild(i2)
		g.appendChild(b1)
		g.appendChild(b2)
	}
	function syncAdjKeys() {
		var byKey = {},
			byCode = {}
		ST.accounts.forEach(function (a) {
			byKey[a.key] = a
			if (a.code) byCode[a.code] = a
		})
		ST.adjustments.forEach(function (adj) {
			(adj.lines || []).forEach(function (ln) {
				if (byKey[ln.key]) return
				var a = ln.code ? byCode[ln.code] : null
				ln.key = a ? a.key : null
			})
		})
	}

	/* ---------------- 计算与渲染 ---------------- */
	function recompute() {
		if (!ST.accounts.length) {
			ST.calc = null
			renderAll()
			return
		}
		/* 报表类型换了（月报取本期、季报 / 年报取累计），重新按新口径汇总一次一级科目 */
		if (ST.rawAccounts && window.WDTop && ST.rollupRT !== ST.options.reportType) {
			try {
				var rr = topMod().rollup(ST.rawAccounts, {
					Core: Core,
					Coa: window.WDCoa,
					reportType: ST.options.reportType,
				})
				ST.accounts = rr.accounts
				ST.rollup = rr
				ST.rollupRT = ST.options.reportType
				syncAdjKeys()
			} catch (e) {}
		}
		if (Coa) {
			try {
				Coa.register(ST.accounts)
			} catch (e) {}
		}
		var opt = {}
		for (var ok in ST.options) opt[ok] = ST.options[ok]
		/* 一级科目行的余额已经按报表类型选好了，直接用该数；一级之间没有父子关系，不需净额化 */
		opt.mode = "strict"
		opt.pres = "net"
		ST.calc = Core.compute({ accounts: ST.accounts, adjustments: ST.adjustments, options: opt })
		/* 调整用到了底稿上没有的科目时，compute 会自动补行，这里回写，让表格、导出、存档都能看到 */
		if (ST.calc && ST.calc.accounts && ST.calc.accounts.length !== ST.accounts.length) {
			ST.accounts = ST.calc.accounts
			syncAdjKeys()
		}
		renderAll()
		save()
	}
	function renderAll() {
		renderDash()
		renderAccTable()
		renderAdjList()
		renderCheck()
		$("expName").textContent = ST.accounts.length ? "文件名：" + Write.fileName({ meta: ST.meta, options: ST.options }) : ""
	}
	function renderDash() {
		var c = ST.calc
		if (!c) {
			;["kAsset", "kLiab", "kEq", "kDiff"].forEach(function (id) {
				$(id).textContent = "—"
			})
			$("pAcc").textContent = "未导入科目"
			$("pAdj").textContent = "0 条调整"
			$("pIssue").textContent = "无提醒"
			$("pIssue").className = "pill"
			$("kDiffBox").className = "kpi"
			return
		}
		var T = c.totals
		$("kAsset").textContent = fmt(T.asset)
		$("kAssetSub").textContent = fmtW(T.asset) + " 万元"
		$("kLiab").textContent = fmt(T.liab)
		$("kLiabSub").textContent = fmtW(T.liab) + " 万元"
		$("kEq").textContent = fmt(T.equity)
		$("kEqSub").textContent = "权益类 " + fmt(T.equity4) + " + 本期利润 " + fmt(T.profit)
		$("kDiff").textContent = fmt(T.diff)
		$("kDiffBox").className = "kpi " + (T.ok ? "ok" : "bad")
		$("kDiffSub").textContent = T.ok ? "✓ 平衡，底稿没做错" : "✗ 不平衡，还有项��加进去"
		$("pAcc").textContent = ST.accounts.length + " 个科目"
		var legs = 0
		ST.adjustments.forEach(function (a) {
			legs += (a.lines || []).length
		})
		$("pAdj").textContent = ST.adjustments.length + " 条调整 / " + legs + " 行分录"
		var p = $("pIssue")
		if (c.errCount) {
			p.textContent = "错误 " + c.errCount + " 项，警告 " + c.warnCount + " 项"
			p.className = "pill r"
		} else if (c.warnCount) {
			p.textContent = "警告 " + c.warnCount + " 项"
			p.className = "pill y"
		} else {
			p.textContent = "无异常"
			p.className = "pill g"
		}
	}
	var REPORT_LABEL = { month: "月报", quarter: "季报", annual: "半年报 / 年报" }
	function topMod() {
		var m = window.WDTop
		if (!m || typeof m.rollup !== "function")
			throw new Error("一级汇总模块没加载成功，请把压缩包里的文件全部重新上传，再按 Ctrl+F5 强制刷新")
		return m
	}
	var REPORT_HINT = {
		month: "月报：损益类取【本期发生额】。只看一级科目：底稿里的明细金额会按科目编号前 4 位汇总到一级科目，一分钱不丢。",
		quarter: "季报：损益类取【本年累计发生额】。只看一级科目：底稿里的明细金额会按科目编号前 4 位汇总到一级科目，一分钱不丢。",
		annual: "半年报 / 年报（两者口径完全相同）：损益类取【本年累计发生额】。同样只看一级科目，明细按前 4 位汇总。",
	}
	function applyReport() {
		var rt = ST.options.reportType || "quarter"
		if (!["month", "quarter", "annual"].indexOf) rt = "quarter"
		if ($("selReport")) $("selReport").value = rt
		if ($("reportHint")) $("reportHint").textContent = REPORT_HINT[rt] || ""
		if ($("pReport")) $("pReport").textContent = REPORT_LABEL[rt] || "季报"
		try {
			document.body.setAttribute("data-report", rt)
		} catch (e) {}
	}
	function dirBadge(d) {
		if (d === "借") return '<span class="bg dr">借</span>'
		if (d === "贷") return '<span class="bg cr">贷</span>'
		return '<span class="bg flat">平</span>'
	}
	function renderAccTable() {
		var tbl = $("accTbl"),
			head = tbl.tHead,
			body = tbl.tBodies[0]
		head.innerHTML =
			"<tr><th>科目编号</th><th>科目名称</th><th>计入类别</th><th>取数口径</th>" +
			'<th class="n">期初</th><th class="n">本期借方</th><th class="n">本期贷方</th><th class="c">方向</th><th class="n">余额金额</th>' +
			'<th class="n">调整后金额</th><th class="n">调整净额</th><th class="c">笔数</th><th>提醒</th></tr>'
		body.innerHTML = ""
		if (!ST.calc) {
			body.innerHTML = '<tr><td colspan="13" class="muted" style="padding:22px;text-align:center">还没导入底稿</td></tr>'
			$("accCount").textContent = ""
			$("accFoot").innerHTML = ""
			return
		}
		var rowBy = {}
		ST.calc.rows.forEach(function (r) {
			rowBy[r.key] = r
		})
		var q = ST.flt.q.trim().toLowerCase(),
			shown = 0
		ST.accounts.forEach(function (a) {
			var r = rowBy[a.key]
			if (q && (a.code || "").toLowerCase().indexOf(q) < 0 && (a.name || "").toLowerCase().indexOf(q) < 0) return
			if (ST.flt.onlyAdj && (!r || !r.trace.length)) return
			if (ST.flt.onlyFlag && (!r || !r.flags.length)) return
			shown++
			var tr = mk("tr", (a.hasChildren ? "parent " : "") + (a.cat === Core.CAT.NONE ? "none" : ""))
			var ind = a.level > 1 ? " ind" + Math.min(3, a.level - 1) : ""
			var h = '<td class="code">' + esc(a.code) + "</td>"
			h += '<td class="name' + ind + '">' + esc(a.name) + (a.hasChildren ? '<span class="tag">含下级</span>' : "") + (a.virtual ? '<span class="tag" title="底稿里没有这行，调整时自动新增，基数按 0">新增科目</span>' : "") + (a.isZero && !a.hasChildren && !a.virtual ? '<span class="tag" title="本期不发生、余额也为 0，仍保留列示">无发生</span>' : "") + "</td>"
			h += "<td></td><td></td>"
			h += '<td class="n' + (Core.num(a.openAmt) ? "" : " zero") + '">' + (Core.num(a.openAmt) ? dirBadge(a.openDir) + " " + fmt(a.openAmt) : "—") + "</td>"
			h += '<td class="n' + (Core.num(a.dr) ? "" : " zero") + '">' + (Core.num(a.dr) ? fmt(a.dr) : "—") + "</td>"
			h += '<td class="n' + (Core.num(a.cr) ? "" : " zero") + '">' + (Core.num(a.cr) ? fmt(a.cr) : "—") + "</td>"
			h += '<td class="c">' + dirBadge(r ? r.baseDir : a.endDir) + "</td>"
			h += '<td class="n">' + fmt(r ? r.baseAmt : a.endAmt) + "</td>"
			if (!r || a.cat === Core.CAT.NONE) {
				h += '<td class="n zero">不计入</td><td class="n zero">—</td><td class="c zero">—</td><td class="small muted">不计入合计（原表汇总行）</td>'
			} else {
				var net = Core.R2(r.adjusted - r.baseAmt)
				h += '<td class="n' + (r.trace.length ? " chg" : "") + '">' + fmt(r.adjusted) + "</td>"
				h += '<td class="n' + (Math.abs(net) > 0.004 ? " chg" : " zero") + '">' + (Math.abs(net) > 0.004 ? (net > 0 ? "+" : "") + fmt(net) : "—") + "</td>"
				h += '<td class="c">' + (r.trace.length ? '<span class="bg b">' + r.trace.length + " 笔</span>" : '<span class="zero">—</span>') + "</td>"
				var fl = (r.flags || []).map(function (f) {
					return esc(f)
				})
				h += '<td class="small">' + (fl.length ? '<span class="bg y">!</span> ' + fl.join("；") : "") + "</td>"
			}
			tr.innerHTML = h
			var tds = tr.getElementsByTagName("td")
			var selC = mk("select")
			CATS.forEach(function (c) {
				var o = mk("option", null, c)
				o.value = c
				selC.appendChild(o)
			})
			selC.value = a.cat
			selC.onchange = function () {
				a.cat = selC.value
				recompute()
			}
			tds[2].appendChild(selC)
			var selB = mk("select")
			BASES.forEach(function (b) {
				var o = mk("option", null, b[0] === "auto" && r ? "自动（" + (Core.BASIS_LABEL[r.baseUsed] || "") + "）" : b[1])
				o.value = b[0]
				selB.appendChild(o)
			})
			selB.value = a.basis || "auto"
			selB.onchange = function () {
				a.basis = selB.value
				recompute()
			}
			tds[3].appendChild(selB)
			if (r && r.effCat && r.effCat !== a.cat && a.cat !== Core.CAT.NONE) {
				tds[2].appendChild(mk("span", "tag", "实际计入 " + esc(r.effCat)))
			}
			body.appendChild(tr)
		})
		$("accCount").textContent = "显示 " + shown + " / " + ST.accounts.length + " 行"
		var T = ST.calc.totals
		$("accFoot").innerHTML =
			'<span>调整后合计：<b class="num">资产 ' +
			fmt(T.asset) +
			"</b></span><span>负债 <b>" +
			fmt(T.liab) +
			"</b></span><span>所有者权益 <b>" +
			fmt(T.equity) +
			'</b></span><span class="' +
			(T.ok ? "bg g" : "bg r") +
			'">差额 ' +
			fmt(T.diff) +
			(T.ok ? " ✓" : " ✗") +
			"</span>"
	}
	function kvRow(list, label, val, kind, note) {
		var d = mk("div", "r")
		var cls = kind === "ok" ? "bg g" : kind === "bad" ? "bg r" : ""
		d.innerHTML = "<span>" + esc(label) + (note ? ' <span class="muted small">' + esc(note) + "</span>" : "") + "</span>" + (cls ? '<span class="' + cls + '">' + esc(typeof val === "string" ? val : fmt(val)) + "</span>" : "<b>" + esc(typeof val === "string" ? val : fmt(val)) + "</b>")
		list.appendChild(d)
	}
	function renderCheck() {
		var bl = $("balList"),
			il = $("impList"),
			is = $("issueList")
		bl.innerHTML = ""
		il.innerHTML = ""
		is.innerHTML = ""
		if (!ST.calc) {
			bl.innerHTML = il.innerHTML = '<div class="r muted">导入底稿后显示</div>'
			return
		}
		var T = ST.calc.totals,
			imp = ST.calc.import
		kvRow(bl, "一、资产合计", T.asset)
		kvRow(bl, "二、负债合计", T.liab)
		kvRow(bl, "三、所有者权益合计", T.equity)
		kvRow(bl, "　　权益类科目（4xxx）", T.equity4)
		kvRow(bl, "　　本期未结转利润", T.profit, "", "收入 " + fmt(T.rev) + " − 费用 " + fmt(T.exp))
		kvRow(bl, "四、负债 + 所有者权益", T.liabEquity)
		kvRow(bl, "差额（应为 0.00）", fmt(T.diff), T.ok ? "ok" : "bad")
		kvRow(bl, "试算平衡：借方 / 贷方", fmt(T.drTotal) + " / " + fmt(T.crTotal), Math.abs(Core.R2(T.drTotal - T.crTotal)) < 0.005 ? "ok" : "bad")
		kvRow(il, "期末余额：借方", imp.endDr)
		kvRow(il, "期末余额：贷方", imp.endCr)
		kvRow(il, "期末差额", fmt(imp.endDiff), Math.abs(imp.endDiff) < 0.005 ? "ok" : "bad")
		kvRow(il, "期初余额：借 / 贷", fmt(imp.openDr) + " / " + fmt(imp.openCr), Math.abs(imp.openDiff) < 0.005 ? "ok" : "bad")
		kvRow(il, "本期发生：借 / 贷", fmt(imp.hapDr) + " / " + fmt(imp.hapCr), Math.abs(imp.hapDiff) < 0.005 ? "ok" : "bad")
		kvRow(il, "取数口径", ST.calc.mode === "strict" ? "全部取期末余额" : "季报：损益类取本期累计")
		kvRow(il, "方向处理", ST.calc.pres === "net" ? "按一级科目净额" : ST.calc.pres === "gross" ? "逐行重分类" : "不重分类")
		var iss = ST.calc.issues || []
		if (!iss.length) {
			is.innerHTML = '<div class="iss ok"><span class="k">通过</span><span>分录借贷相等、科目均已选定、导入数据试算平衡，未发现异常。</span></div>'
		} else {
			iss.forEach(function (it) {
				var d = mk("div", "iss " + (it.level === "error" ? "error" : "warn"))
				d.innerHTML = '<span class="k">' + (it.level === "error" ? "错误" : "警告") + (it.tag ? " · " + esc(it.tag) : "") + "</span><span>" + esc(it.text) + "</span>"
				is.appendChild(d)
			})
		}
	}

	/* ---------------- 科目选择器 ---------------- */
	function accPicker(leg, onPick) {
		var box = mk("div", "acsel")
		var inp = mk("input")
		inp.type = "text"
		inp.placeholder = "搜科目编号 / 名称"
		var list = mk("div", "list")
		box.appendChild(inp)
		box.appendChild(list)
		var cur = null
		ST.accounts.forEach(function (a) {
			if (a.key === leg.key) cur = a
		})
		/* 与批量粘贴预览保持一致：都显示全路径，避免「应收账款-工程款」变成孤零零的「工程款」 */
		function fullName(code, fallback) {
			var p = ""
			if (Coa && Coa.pathOf) {
				try {
					p = Coa.pathOf(code) || ""
				} catch (e) {}
			}
			if (p && fallback && p.indexOf(fallback) < 0 && fallback.indexOf("-") >= 0) return fallback
			return p || fallback || ""
		}
		inp.value = cur ? cur.code + "  " + fullName(cur.code, leg.name || cur.name) : ""
		if (!cur && leg.code) inp.value = leg.code + "  " + fullName(leg.code, leg.name)
		/* 有科目编号但底稿里没这个明细：季/月报会并入上级，不是错误 */
		if (!cur && !leg.code) inp.className = "err"
		if (!cur && leg.code) {
			inp.className = "warn"
			inp.title = "底稿里没有这个明细科目：季报 / 月报口径下金额会并入最近的上级科目，仍然进合计；换成年报 / 半年报口径会单独列一行"
		}
		var idx = -1,
			hits = []
		function draw(q) {
			q = (q || "").trim()
			var ql = q.toLowerCase()
			var annual = (ST.options.reportType || "quarter") === "annual"
			var have = {}
			var arr = []
			/* 先列底稿里真存在的科目 */
			ST.accounts.forEach(function (a) {
				if (a.cat === Core.CAT.NONE) return
				if (ql && (a.code || "").toLowerCase().indexOf(ql) < 0 && (a.name || "").toLowerCase().indexOf(ql) < 0) return
				have[a.code] = true
				arr.push({ code: a.code, name: a.name, label: a.name, cat: a.cat, acc: a, from: "底稿", hasChildren: a.hasChildren })
			})
			/* 再补科目大全：年报默认全明细，月/季报默认一级二级，一旦输入关键字则不限层级 */
			if (Coa) {
				try {
					var extra = Coa.search(q, 90, q || annual ? {} : { maxLevel: 1 }) || []
					extra.forEach(function (r) {
						if (have[r.code]) return
						have[r.code] = true
						arr.push({
							code: r.code,
							name: r.name,
							label: Coa.pathOf(r.code) || r.name,
							cat: Core.autoCategory(r.code, r.name),
							acc: null,
							from: r.custom ? "新增科目" : "科目大全",
							hasChildren: false,
						})
					})
				} catch (e) {}
			}
			hits = arr.slice(0, 90)
			list.innerHTML = ""
			if (!hits.length) {
				list.innerHTML = '<div class="muted" style="padding:8px 9px">没找到科目，换个关键字试试（能搜编号、全名、简称）</div>'
				return
			}
			hits.forEach(function (a, i) {
				var d = mk("div", i === idx ? "sel" : "")
				d.innerHTML =
					'<span class="cd">' +
					esc(a.code) +
					"</span><span>" +
					esc(a.label) +
					"</span><em>" +
					esc(a.cat) +
					(a.hasChildren ? " · 含下级" : "") +
					(a.from !== "底稿" ? " · " + a.from : "") +
					"</em>"
				d.onmousedown = function (ev) {
					ev.preventDefault()
					choose(a)
				}
				list.appendChild(d)
			})
		}
		function choose(a) {
			leg.key = a.acc ? a.acc.key : null
			leg.code = a.code
			leg.name = a.name
			inp.value = a.code + "  " + (a.label || a.name)
			inp.className = a.acc ? "" : "warn"
			inp.title = a.acc ? "" : "底稿里没有这行，计算和导出时会自动新增一行���基数 0）"
			box.classList.remove("open")
			onPick()
		}
		inp.onfocus = function () {
			idx = -1
			draw("")
			box.classList.add("open")
			inp.select()
		}
		inp.oninput = function () {
			idx = 0
			draw(inp.value)
			box.classList.add("open")
		}
		inp.onblur = function () {
			setTimeout(function () {
				box.classList.remove("open")
				var a = null
				ST.accounts.forEach(function (x) {
					if (x.key === leg.key) a = x
				})
				if (a) {
					inp.value = a.code + "  " + a.name
					inp.className = ""
					return
				}
				var rec = leg.code && Coa ? Coa.byCode(leg.code) : null
				if (rec) {
					inp.value = leg.code + "  " + (Coa.pathOf(leg.code) || rec.name)
					inp.className = "warn"
					inp.title = "底稿里没有这行，计算和导出时会自动新增一行（基数 0）"
				} else {
					inp.className = leg.code ? "warn" : "err"
				}
			}, 120)
		}
		inp.onkeydown = function (ev) {
			if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
				ev.preventDefault()
				idx += ev.key === "ArrowDown" ? 1 : -1
				if (idx < 0) idx = hits.length - 1
				if (idx >= hits.length) idx = 0
				draw(inp.value)
				var sel = list.querySelector(".sel")
				if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: "nearest" })
			} else if (ev.key === "Enter") {
				if (hits[idx < 0 ? 0 : idx]) {
					ev.preventDefault()
					choose(hits[idx < 0 ? 0 : idx])
				}
			} else if (ev.key === "Escape") box.classList.remove("open")
		}
		return box
	}

	/* ---------------- 调整录入 ---------------- */
	function newLeg(dir) {
		return { key: null, code: "", dir: dir || "借", amount: "", memo: "" }
	}
	function addAdj(tpl) {
		var adj = { id: uid(), title: (tpl && tpl.title) || "未命名调整", note: (tpl && tpl.note) || "", lines: [] }
		if (tpl && tpl.lines) {
			tpl.lines.forEach(function (l) {
				var a = l.code ? Core.findAccount(ST.accounts, l.code) : null
				if (!a && l.acc) a = Core.findAccount(ST.accounts, l.acc)
				adj.lines.push({ key: a ? a.key : null, code: a ? a.code : l.code || "", name: l.name || "", dir: l.dir, amount: "", memo: l.memo || "" })
			})
		} else {
			adj.lines.push(newLeg("借"), newLeg("贷"))
		}
		ST.adjustments.push(adj)
		recompute()
		setTimeout(function () {
			var cards = $("adjList").children
			var last = cards[cards.length - 1]
			if (last) {
				last.scrollIntoView({ block: "center", behavior: "smooth" })
				var t = last.querySelector("input.ti")
				if (t && !tpl) t.select()
			}
		}, 40)
	}
	function renderAdjList() {
		var box = $("adjList")
		box.innerHTML = ""
		$("adjEmpty").classList.toggle("hide", ST.adjustments.length > 0)
		if (!ST.accounts.length) {
			$("adjEmpty").innerHTML = "先在上方导入底稿，再录入调整（录入时需要从导入的科目里选）。"
			$("adjEmpty").classList.remove("hide")
			$("adjStat").textContent = ""
			return
		}
		var info = ST.calc ? ST.calc.adjInfo : []
		var okN = 0,
			legN = 0
		ST.adjustments.forEach(function (adj, ai) {
			var nfo = info[ai] || { sumDr: 0, sumCr: 0, diff: 0, balanced: true }
			if (nfo.balanced && (adj.lines || []).length) okN++
			legN += (adj.lines || []).length
			var card = mk("div", "adj" + (nfo.balanced ? "" : " bad"))
			/* 头部 */
			var hd = mk("div", "hd")
			hd.appendChild(mk("span", "no", "#" + (ai + 1)))
			var ti = mk("input", "ti")
			ti.type = "text"
			ti.value = adj.title || ""
			ti.placeholder = "调整事项，例：补提暂估合同成本"
			ti.oninput = function () {
				adj.title = ti.value
				save()
			}
			hd.appendChild(ti)
			var bDup = mk("button", "btn sm gho", "复制")
			bDup.type = "button"
			bDup.onclick = function () {
				var c = JSON.parse(JSON.stringify(adj))
				c.id = uid()
				c.title = adj.title + "（副本）"
				ST.adjustments.splice(ai + 1, 0, c)
				recompute()
			}
			var bDel = mk("button", "btn sm dan", "删除")
			bDel.type = "button"
			bDel.onclick = function () {
				if (!confirm("删除调整「" + (adj.title || "未命名") + "」？")) return
				ST.adjustments.splice(ai, 1)
				recompute()
			}
			hd.appendChild(bDup)
			hd.appendChild(bDel)
			card.appendChild(hd)
			/* 分录行 */
			var tbl = mk("table", "legs")
			tbl.innerHTML = '<thead><tr><th style="width:34%">科目</th><th style="width:74px">方向</th><th style="width:19%">金额</th><th>摘要</th><th style="width:38px"></th></tr></thead>'
			var tb = mk("tbody")
			;(adj.lines || []).forEach(function (ln, li) {
				var tr = mk("tr")
				var td1 = mk("td")
				td1.appendChild(
					accPicker(ln, function () {
						recompute()
					}),
				)
				var td2 = mk("td")
				var sd = mk("select")
				;["借", "贷"].forEach(function (d) {
					var o = mk("option", null, d)
					o.value = d
					sd.appendChild(o)
				})
				sd.value = ln.dir === "贷" ? "贷" : "借"
				sd.onchange = function () {
					ln.dir = sd.value
					recompute()
				}
				td2.appendChild(sd)
				var td3 = mk("td")
				var amt = mk("input")
				amt.type = "text"
				amt.inputMode = "decimal"
				amt.placeholder = "0.00"
				amt.style.textAlign = "right"
				amt.value = ln.amount === "" || ln.amount == null ? "" : fmt(ln.amount)
				amt.onfocus = function () {
					amt.value = ln.amount === "" || ln.amount == null ? "" : String(Core.num(ln.amount))
				}
				amt.onblur = function () {
					var v = amt.value.replace(/[,，\s¥￥]/g, "")
					ln.amount = v === "" ? "" : Core.num(v)
					amt.value = ln.amount === "" ? "" : fmt(ln.amount)
					recompute()
				}
				amt.onkeydown = function (ev) {
					if (ev.key === "Enter") amt.blur()
				}
				td3.appendChild(amt)
				var td4 = mk("td")
				var mo = mk("input")
				mo.type = "text"
				mo.value = ln.memo || ""
				mo.placeholder = "例：9 月暂估工程量"
				mo.oninput = function () {
					ln.memo = mo.value
					save()
				}
				td4.appendChild(mo)
				var td5 = mk("td", "act")
				var x = mk("button", "btn sm gho", "✕")
				x.type = "button"
				x.title = "删除这行"
				x.onclick = function () {
					adj.lines.splice(li, 1)
					recompute()
				}
				td5.appendChild(x)
				tr.appendChild(td1)
				tr.appendChild(td2)
				tr.appendChild(td3)
				tr.appendChild(td4)
				tr.appendChild(td5)
				tb.appendChild(tr)
			})
			tbl.appendChild(tb)
			card.appendChild(tbl)
			/* 尾部 */
			var ft = mk("div", "ft")
			var bAdd = mk("button", "btn sm", "+ 分录行")
			bAdd.type = "button"
			bAdd.onclick = function () {
				var dr = 0,
					cr = 0
				adj.lines.forEach(function (l) {
					if (l.dir === "贷") cr += Core.num(l.amount)
					else dr += Core.num(l.amount)
				})
				adj.lines.push(newLeg(dr > cr ? "贷" : "借"))
				recompute()
			}
			ft.appendChild(bAdd)
			var sum = mk("span", "sum", "借方 <b>" + fmt(nfo.sumDr) + "</b>　贷方 <b>" + fmt(nfo.sumCr) + "</b>")
			ft.appendChild(sum)
			ft.appendChild(mk("span", nfo.balanced ? "bg g" : "bg r", nfo.balanced ? "借 = 贷 ✓" : "差 " + fmt(nfo.diff) + " ✗"))
			var nt = mk("input")
			nt.type = "text"
			nt.value = adj.note || ""
			nt.placeholder = "说明 / 依据（会写进 Excel）"
			nt.style.flex = "1"
			nt.style.minWidth = "180px"
			nt.oninput = function () {
				adj.note = nt.value
				save()
			}
			ft.appendChild(nt)
			card.appendChild(ft)
			box.appendChild(card)
		})
		$("adjStat").textContent = ST.adjustments.length ? ST.adjustments.length + " 条调整、" + legN + " 行分录，其中 " + okN + " 条借贷平衡" : ""
	}

	/* ---------------- 粘贴批量录入 ---------------- */
	var PASTE_SAMPLE = "合同成本 14,464,422.35  补暂估\n应付账款 14,464,422.35\n\n合同成本  研发费用暂���入成本\n研发费用 -\n\n合同成本 902,129.85  计提安全生产费\n专项储备 902,129.85\n\n合同成本 787,849.22  分配薪酬\n应付职工薪酬 787,849.22\n\n应收账款-工程款-进度款 60,141,990.00  列批复工程量\n合同结算-价款结算 60,141,990.00\n\n主营业务成本-建造合同成本-自营及外部总分包成本 51,940,128.35  确认收入、成本\n合同履约成本-工程施工-结转 51,940,128.35\n合同结算-收入结转-主营业务收入结转 60,141,990.00\n主营业务收入-建造合同收入-内部总分包收入 9,021,298.50\n主营业务收入-建造合同收入-外部收入-高新收入 51,120,691.50\n\n管理费用-上级管理费  列上缴管理费\n内部往来-日常往来-一般往来 -\n\n长期应付款-折现额  计提长期应付款折现\n财务费用-贴现息-应付款项折现 -\n\n其他应付款-代扣代缴个人款-养老保险金-补充养老保险（年金）  国内三分部列收个人年金\n其他应付款-单位往来款-内部资金占用 -\n\n其他应付款-代扣代缴个人款-住房公积金-基本住房公积金  列住房公积金转国内三分部\n其他应付款-单位往来款-内部资金占用 -\n\n所得税费用-当期所得税费用  计提企业所得税\n应交税费-应交企业所得税-境内所得税 -\n\n待转销项税额  列转增值税进项、销项\n应交增值税 -\n\n税金及附加  计提印花税\n应交税费 -\n\n银行存款 10.28  收取银行存款利息\n财务费用 10.28\n\n财务费用 500.00  农行保证金账户维护费\n财务费用 357.00\n银行存款 857.00\n\n合同成本 20,744.97  7-9月折旧费\n其他应付款-单位往来款-内部资金占用 20,744.97\n\n其他应付款-代扣代缴个人款 120,931.63  个人社保\n应付职工薪酬 254,840.58  单位社保\n其他应付款-单位往来款-内部资金占用 375,772.21\n\n其他应付款-代扣代缴个人款 10,998.11  局个人社保\n应付职工薪酬 22,799.41  局单位社保\n其他应付款-单位往来款-内部资金占用 33,797.52\n\n合同成本-人工费 277,639.99\n应付职工薪酬 254,840.58  单位社保\n应付职工薪酬 22,799.41  局单位社保\n\n银行存款 30,000.00  备用金\n其他应收款 30,000.00\n\n长期应付款-折现额 183211.41  计提长期应付款折现\n财务费用-贴现息-应付款项折现 183211.41\n\n所得税费用-递延所得税负债 27481.71\n递延所得税负债-折现额 27481.71\n\n专项储备 1223.31  安全防护材料报耗\n低值易耗品 1223.31\n\n所得税费用 700120.64  本期应交企业所得税\n应交税费-应交企业所得税-境内所得税 700120.64\n\n应付职工薪酬 112195.6\n其他应付款 112195.6\n"
	var pasteRes = null
	function pasteOpts() {
		return { accounts: ST.accounts }
	}
	function doParse(quiet) {
		var el = $("pasteText")
		var txt = el ? el.value || "" : ""
		if (!txt.trim()) {
			pasteRes = null
			renderPaste()
			if (!quiet) toast("请先把调整内容粘贴到框里", true)
			return
		}
		if (!Paste) {
			toast("粘贴解析模块未加载（lib-paste.js）", true)
			return
		}
		try {
			pasteRes = Paste.parse(txt, pasteOpts())
		} catch (e) {
			pasteRes = null
			toast("解析失败：" + (e && e.message ? e.message : e), true)
		}
		renderPaste()
	}
	function renderPaste() {
		var box = $("pastePrev"),
			st = $("pasteStat"),
			btn = $("btnPasteImport")
		if (!box) return
		box.innerHTML = ""
		if (!pasteRes) {
			if (st) st.innerHTML = ""
			if (btn) btn.disabled = true
			return
		}
		var s = pasteRes.stats
		var errs = pasteRes.issues.filter(function (i) {
			return i.level === "error"
		})
		if (st)
			st.innerHTML =
				"识别出 <b>" +
				s.groups +
				"</b> 条调整、" +
				s.lines +
				" 行分录，其中 <b>" +
				s.balanced +
				"</b> 条借贷平衡" +
				(errs.length ? '；<span class="bg r">' + errs.length + " 处要你确认</span>" : '；<span class="bg g">全部通过</span>') +
				(s.newAccounts ? "；" + s.newAccounts + " 个明细科目自动新增" : "") +
				(pasteRes.auto ? '<br><span class="bg y">原文没有空行，已自动按借贷配平切分，请重点核对每条的边界</span>' : "")
		var bar = mk("div", "pbar")
		bar.innerHTML =
			'<button class="btn sm" type="button" id="btnSelAll">全选</button>' +
			'<button class="btn sm gho" type="button" id="btnSelNone">全不选</button>' +
			'<span class="sub">勾选要导入的调整，科目 / 金额 / 方向 / 摘要都可以直接在下面改，改完点最下面的蓝色「确认导入」按钮才会生效</span>'
		box.appendChild(bar)
		var selCount = 0
		pasteRes.groups.forEach(function (g) {
			if (!g.skip) selCount++
			var c = mk("div", "adj" + (g.balanced && !g.unresolved ? "" : " bad") + (g.skip ? " off" : ""))
			var h = '<div class="hd"><span class="no">' + g.no + "</span>"
			h += '<label class="psel-w"><input type="checkbox" class="psel" data-no="' + g.no + '"' + (g.skip ? "" : " checked") + "> 要这条</label>"
			h += '<input class="ptitle" data-no="' + g.no + '" value="' + esc(g.title || "") + '" placeholder="调整事项（留空自动生成）">'
			h += '<span class="sum">借 ' + fmt(g.sumDr) + " / 贷 " + fmt(g.sumCr) + (g.balanced ? ' <span class="bg g">平</span>' : ' <span class="bg r">差 ' + fmt(g.diff) + "</span>") + "</span></div>"
			h += '<div class="legs">'
			g.lines.forEach(function (l, li) {
				var bad = !l.code
				var neg = Core.num(l.amount) < 0
				h += '<div class="pline' + (bad ? " err" : "") + '">'
				h += '<select class="pdir" data-no="' + g.no + '" data-li="' + li + '">'
				h += '<option value="借"' + (l.dir === "贷" ? "" : " selected") + ">借</option>"
				h += '<option value="贷"' + (l.dir === "贷" ? " selected" : "") + ">贷</option></select>"
				h += '<input class="pacc" list="pacList" data-no="' + g.no + '" data-li="' + li + '" value="' + esc(l.code ? l.code + " " + (l.path || l.name || "") : l.srcText || l.name || "") + '" placeholder="科目编号或名称">'
				h += '<input class="pamt' + (neg ? " red" : "") + '" data-no="' + g.no + '" data-li="' + li + '" value="' + (Core.num(l.amount) ? fmt(l.amount) : "") + '" placeholder="金额">'
				h += '<input class="pmemo" data-no="' + g.no + '" data-li="' + li + '" value="' + esc(l.memo || "") + '" placeholder="行摘要（可留空）">'
				if (l.isNewAcc) h += '<span class="tag">新增明细</span>'
				if (neg) h += '<span class="tag" title="负数按红字处理">红字</span>'
				if (bad) h += '<span class="bg r">没认出科目，直接在左边改</span>'
				h += "</div>"
			})
			h += "</div>"
			c.innerHTML = h
			box.appendChild(c)
		})
		var lbl = selCount ? "确认导入勾选的 " + selCount + " 条" : "没有勾选任何调整"
		if (btn) btn.textContent = lbl
		var foot = mk("div", "pfoot")
		foot.innerHTML =
			'<button class="btn pri big" type="button" id="btnPasteImport2">' + esc(lbl) + '</button>' +
			'<span class="sub">导入后会立即反映到上面的科目表、调整清单和右上角的资产 / 负债 / 权益校验</span>'
		box.appendChild(foot)
		bindPasteEdit()
		if (errs.length) {
			var d = mk("div", "issues")
			errs.slice(0, 15).forEach(function (i) {
				d.appendChild(mk("div", "iss error", esc(i.text)))
			})
			box.appendChild(d)
		}
		if (btn) btn.disabled = false
		var b2 = document.getElementById("btnPasteImport2")
		if (b2) b2.onclick = importPaste
		var ba = document.getElementById("btnSelAll")
		var bn = document.getElementById("btnSelNone")
		if (ba)
			ba.onclick = function () {
				pasteRes.groups.forEach(function (g) {
					g.skip = false
				})
				renderPaste()
			}
		if (bn)
			bn.onclick = function () {
				pasteRes.groups.forEach(function (g) {
					g.skip = true
				})
				renderPaste()
			}
	}
	function pasteResolveText(t) {
		t = String(t || "").trim()
		if (!t || !Coa) return null
		var m = t.match(/^([0-9]{3,})\s*(.*)$/)
		if (m) {
			var rec = Coa.byCode(m[1])
			if (rec) return { code: rec.code, name: rec.name, path: rec.path }
		}
		try {
			var r = Coa.resolve(t)
			if (r && r.ok) {
				var rc = Coa.byCode(r.code)
				return { code: r.code, name: rc ? rc.name : t, path: rc ? rc.path : t }
			}
		} catch (e) {}
		var hits = Coa.search(t, 1)
		if (hits && hits.length) return { code: hits[0].code, name: hits[0].name, path: hits[0].path }
		return null
	}
	function recalcGroup(g) {
		var dr = 0,
			cr = 0
		g.lines.forEach(function (l) {
			var v = Core.num(l.amount)
			if (l.dir === "贷") cr += v
			else dr += v
		})
		g.sumDr = Core.R2(dr)
		g.sumCr = Core.R2(cr)
		g.diff = Core.R2(dr - cr)
		g.balanced = Math.abs(g.diff) < 0.005
		g.unresolved = g.lines.filter(function (l) {
			return !l.code
		}).length
	}
	function bindPasteEdit() {
		var box = $("pastePrev")
		if (!box || box.__bound) return
		box.__bound = true
		box.addEventListener("input", function (e) {
			var t = e.target
			if (!t.classList || !t.classList.contains("pacc")) return
			var dl = $("pacList")
			if (!dl || !Coa) return
			dl.innerHTML = ""
			;(Coa.search(t.value, 20) || []).forEach(function (hh) {
				var o = document.createElement("option")
				o.value = hh.code + " " + hh.path
				dl.appendChild(o)
			})
		})
		box.addEventListener("change", function (e) {
			var t = e.target
			if (!t.classList || !pasteRes) return
			var no = +t.getAttribute("data-no")
			var g = null
			pasteRes.groups.forEach(function (x) {
				if (x.no === no) g = x
			})
			if (!g) return
			if (t.classList.contains("psel")) {
				g.skip = !t.checked
				renderPaste()
				return
			}
			if (t.classList.contains("ptitle")) {
				g.title = t.value
				return
			}
			var l = g.lines[+t.getAttribute("data-li")]
			if (!l) return
			if (t.classList.contains("pacc")) {
				var hit = pasteResolveText(t.value)
				if (hit) {
					l.code = hit.code
					l.name = hit.name
					l.path = hit.path
					l.isNewAcc = false
					l.placeholder = false
				} else {
					l.code = ""
					l.name = t.value
					l.path = ""
					toast("还是没找到这个科目，试试直接输科目编号", true)
				}
			} else if (t.classList.contains("pamt")) {
				l.amount = Core.num(String(t.value).replace(/,/g, ""))
			} else if (t.classList.contains("pdir")) {
				l.dir = t.value
			} else if (t.classList.contains("pmemo")) {
				l.memo = t.value
			}
			recalcGroup(g)
			renderPaste()
		})
	}
	function importPaste() {
		if (!pasteRes) {
			doParse()
			if (!pasteRes) return
		}
		if (!ST.accounts.length) {
			toast("先导入底稿，再导入调整", true)
			return
		}
		var errs = pasteRes.groups.filter(function (g) {
			return !g.skip && (!g.balanced || g.unresolved)
		}).length
		if (errs && !confirm("还有 " + errs + " 处要确认（科目没认出来或借贷不相等），仍然导入吗？\n导入后可以在下面的卡片里逐条修改。")) return
		var stamp = Date.now()
		var add = pasteRes.groups
			.filter(function (g) {
				return !g.skip
			})
			.map(function (g, i) {
				var lns = g.lines
					.filter(function (l) {
						return !!l.code
					})
					.map(function (l) {
						return { code: l.code, name: l.path || l.name, dir: l.dir, amount: Core.num(l.amount), memo: l.memo || "" }
					})
				var ti = g.title || ""
				if (!ti && Paste && Paste.autoMemo) ti = Paste.autoMemo(lns) || ""
				return { id: "p" + stamp + "-" + (i + 1), title: ti, note: "粘贴导入", lines: lns }
			})
			.filter(function (a) {
				return a.lines.length
			})
		var n = add.length
		if (!n) {
			toast("没有勾选任何可导入的调整", true)
			return
		}
		ST.adjustments = ST.adjustments.concat(add)
		syncAdjKeys()
		recompute()
		var el = $("pasteText")
		if (el) el.value = ""
		pasteRes = null
		renderPaste()
		toast("已导入 " + n + " 条调整，摘要已自动生成")
		setTimeout(function () {
			var box = $("adjList")
			if (box && box.lastChild && box.lastChild.scrollIntoView) box.lastChild.scrollIntoView({ block: "center", behavior: "smooth" })
		}, 60)
	}
	function legsForMemo(adj) {
		var byKey = {}
		ST.accounts.forEach(function (a) {
			byKey[a.key] = a
		})
		return (adj.lines || []).map(function (l) {
			var a = byKey[l.key]
			return { code: l.code || (a ? a.code : ""), name: l.name || (a ? a.name : ""), dir: l.dir, amount: Core.num(l.amount), memo: l.memo || "" }
		})
	}
	function genMemos() {
		if (!Paste || !ST.adjustments.length) {
			toast("还没有调整需要生成摘要", true)
			return
		}
		var n = 0
		ST.adjustments.forEach(function (adj) {
			var lines = legsForMemo(adj)
			var gen = ""
			try {
				gen = Paste.autoMemo(lines) || ""
			} catch (e) {}
			if (!gen) return
			if (!adj.title || adj.title === "未命名调整" || adj.title === "未命名") {
				adj.title = gen
				n++
			}
			;(adj.lines || []).forEach(function (l) {
				if (!String(l.memo || "").trim()) {
					l.memo = gen
					n++
				}
			})
		})
		recompute()
		toast(n ? "已自动生成 " + n + " 处摘要" : "摘要都填好了，不用生成")
	}
	function loadPasteSample() {
		var el = $("pasteText")
		if (!el) return
		el.value = PASTE_SAMPLE
		doParse()
		toast("已填入 25 条常用调整样例，可直接改金额")
	}

	/* ---------------- 常用模板（由样例文本自动生成） ---------------- */
	var TPL = [{ title: "空白调整（自己填）", note: "", lines: [{ acc: "", dir: "借", memo: "" }, { acc: "", dir: "贷", memo: "" }] }]
	function buildTpl() {
		if (!Paste) return
		try {
			var r = Paste.parse(PASTE_SAMPLE, pasteOpts())
			var out = []
			r.groups.forEach(function (g) {
				out.push({
					title: g.title || "调整",
					note: "常用模板，金额留空自己填",
					lines: g.lines.map(function (l) {
						return { acc: l.code || l.name, code: l.code, name: l.name, dir: l.dir, memo: l.memo || "" }
					}),
				})
			})
			if (out.length) TPL = out.concat([{ title: "空白调整（自己填）", note: "", lines: [{ acc: "", dir: "借", memo: "" }, { acc: "", dir: "贷", memo: "" }] }])
		} catch (e) {}
	}
	function fillTpl() {
		var s = $("selTpl")
		s.innerHTML = '<option value="">从常用模板新增…</option>'
		TPL.forEach(function (t, i) {
			var o = mk("option", null, t.title)
			o.value = String(i)
			s.appendChild(o)
		})
		s.onchange = function () {
			var i = parseInt(s.value, 10)
			if (isNaN(i)) return
			if (!ST.accounts.length) {
				toast("先导入底稿再新增调整", true)
				s.value = ""
				return
			}
			addAdj(TPL[i])
			s.value = ""
		}
	}

	/* ---------------- 导出 ---------------- */
	function dl(blob, name) {
		var u = URL.createObjectURL(blob),
			a = mk("a")
		a.href = u
		a.download = name
		document.body.appendChild(a)
		a.click()
		setTimeout(function () {
			document.body.removeChild(a)
			URL.revokeObjectURL(u)
		}, 1200)
	}
	function model() {
		return { accounts: ST.accounts, adjustments: ST.adjustments, options: ST.options, meta: ST.meta }
	}
	async function exportXlsx() {
		if (!ST.accounts.length) {
			toast("先导入底稿", true)
			return
		}
		var btn = $("btnExport"),
			old = btn.textContent
		btn.disabled = true
		btn.textContent = "正在生成…"
		try {
			var m = model(),
				c = Core.compute(m)
			var u8 = await Write.buildXlsx(m, c, Core)
			dl(new Blob([u8], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), Write.fileName(m))
			toast("已导出：" + Write.fileName(m) + (c.totals.ok ? "（平衡 ✓）" : "（注意：尚未平衡）"), !c.totals.ok)
		} catch (e) {
			toast("导出失败：" + (e && e.message ? e.message : e), true)
		} finally {
			btn.disabled = false
			btn.textContent = old
		}
	}
	function saveJson() {
		if (!ST.accounts.length) {
			toast("没有可存的数据", true)
			return
		}
		var n = (Write.fileName(model()) || "季报底稿").replace(/\.xlsx$/, "") + "_存档.json"
		dl(new Blob([JSON.stringify(dump(), null, 1)], { type: "application/json" }), n)
		toast("已导出存档，下次用「读档」回来继续做")
	}
	async function loadJson(file) {
		try {
			var o = JSON.parse(await file.text())
			if (!restore(o)) throw new Error("存档里没有科目数据")
		} catch (e) {
			toast("读档失败：" + (e && e.message ? e.message : e), true)
		}
	}

	/* ---------------- 示例 ---------------- */
	async function loadDemo() {
		try {
			var res = await fetch("sample-201909.xls")
			if (!res.ok) throw new Error("HTTP " + res.status)
			var buf = await res.arrayBuffer()
			var ok = await importFile({ name: "示例_201909科目余额表.xls", arrayBuffer: function () {
				return Promise.resolve(buf)
			} })
			if (!ok) return
			ST.adjustments = Demo && Demo.build ? Demo.build(ST.accounts, Core) : []
			recompute()
			var T = ST.calc.totals
			toast("已载入示例：" + ST.adjustments.length + " 条调整，" + (T.ok ? "平衡 ✓" : "差额 " + fmt(T.diff)), !T.ok)
		} catch (e) {
			toast("示例载入失败（" + (e && e.message ? e.message : e) + "）。本地直接双击打开 index.html 时浏览器禁止读取同目录文件，请部署后使用，或直接选本地文件导入。", true)
		}
	}

	/* ---------------- 事件绑定 ---------------- */
	function bind() {
		var drop = $("drop"),
			file = $("file")
		;["dragenter", "dragover"].forEach(function (ev) {
			drop.addEventListener(ev, function (e) {
				e.preventDefault()
				drop.classList.add("over")
			})
		})
		;["dragleave", "dragend"].forEach(function (ev) {
			drop.addEventListener(ev, function () {
				drop.classList.remove("over")
			})
		})
		drop.addEventListener("drop", function (e) {
			e.preventDefault()
			drop.classList.remove("over")
			var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
			if (f) /\.json$/i.test(f.name) ? loadJson(f) : importFile(f)
		})
		/* 整页都能拖入：不拦下浏览器会直接下载 / 打开文件 */
		function hasFiles(e) {
			var t = e.dataTransfer && e.dataTransfer.types
			if (!t) return false
			for (var i = 0; i < t.length; i++) if (t[i] === "Files") return true
			return false
		}
		;["dragenter", "dragover"].forEach(function (ev) {
			document.addEventListener(
				ev,
				function (e) {
					if (!hasFiles(e)) return
					e.preventDefault()
					try {
						e.dataTransfer.dropEffect = "copy"
					} catch (err) {}
					drop.classList.add("over")
				},
				false
			)
		})
		document.addEventListener(
			"dragleave",
			function (e) {
				if (!e.relatedTarget) drop.classList.remove("over")
			},
			false
		)
		document.addEventListener(
			"drop",
			function (e) {
				if (!hasFiles(e)) return
				e.preventDefault()
				drop.classList.remove("over")
				var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
				if (f) /\.json$/i.test(f.name) ? loadJson(f) : importFile(f)
			},
			false
		)
		drop.addEventListener("click", function (e) {
			if (e.target.tagName !== "BUTTON") file.click()
		})
		$("btnPick").onclick = function (e) {
			e.stopPropagation()
			file.click()
		}
		file.onchange = function () {
			if (file.files[0]) importFile(file.files[0])
			file.value = ""
		}
		$("btnDemo").onclick = loadDemo
		$("btnDemo2").onclick = function (e) {
			e.stopPropagation()
			loadDemo()
		}
		$("btnSave").onclick = saveJson
		$("btnSave2").onclick = saveJson
		$("btnLoad").onclick = function () {
			$("fileJson").click()
		}
		$("fileJson").onchange = function () {
			var f = $("fileJson").files[0]
			if (f) loadJson(f)
			$("fileJson").value = ""
		}
		$("btnReset").onclick = function () {
			if (!confirm("清空当前底稿和所有调整？建议先点「存档」。")) return
			ST.accounts = []
			ST.adjustments = []
			ST.src = null
			ST.calc = null
			ST.meta = { title: "", period: "", entity: "" }
			try {
				localStorage.removeItem(LS)
			} catch (e) {}
			$("impInfo").classList.add("hide")
			renderAll()
			toast("已清空")
		}
		$("btnExport").onclick = exportXlsx
		$("btnAddAdj").onclick = function () {
			if (!ST.accounts.length) {
				toast("先导入底稿", true)
				return
			}
			addAdj(null)
		}
		$("selMode").onchange = function () {
			ST.options.mode = $("selMode").value
			recompute()
		}
		$("selPres").onchange = function () {
			ST.options.pres = $("selPres").value
			recompute()
		}
		if ($("selReport"))
			$("selReport").onchange = function () {
				ST.options.reportType = $("selReport").value
				applyReport()
				if (ST.accounts.length) recompute()
				else save()
				toast("已切为" + (REPORT_LABEL[ST.options.reportType] || "季报"))
			}
		if ($("btnPasteParse"))
			$("btnPasteParse").onclick = function () {
				doParse()
			}
		if ($("btnPasteImport")) $("btnPasteImport").onclick = importPaste
		if ($("btnPasteSample")) $("btnPasteSample").onclick = loadPasteSample
		if ($("btnPasteClear"))
			$("btnPasteClear").onclick = function () {
				$("pasteText").value = ""
				pasteRes = null
				renderPaste()
			}
		if ($("btnGenMemo")) $("btnGenMemo").onclick = genMemos
		if ($("pasteText")) {
			var pt
			$("pasteText").oninput = function () {
				clearTimeout(pt)
				pt = setTimeout(function () {
					doParse(true)
				}, 500)
			}
		}
		var t
		$("accSearch").oninput = function () {
			clearTimeout(t)
			t = setTimeout(function () {
				ST.flt.q = $("accSearch").value
				renderAccTable()
			}, 160)
		}
		$("onlyAdj").onchange = function () {
			ST.flt.onlyAdj = $("onlyAdj").checked
			renderAccTable()
		}
		$("onlyFlag").onchange = function () {
			ST.flt.onlyFlag = $("onlyFlag").checked
			renderAccTable()
		}
		;[
			["mTitle", "title"],
			["mPeriod", "period"],
			["mEntity", "entity"],
		].forEach(function (p) {
			$(p[0]).oninput = function () {
				ST.meta[p[1]] = $(p[0]).value
				$("expName").textContent = "文件名：" + Write.fileName(model())
				save()
			}
		})
		document.addEventListener("keydown", function (e) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
				e.preventDefault()
				saveJson()
			}
		})
		window.addEventListener("beforeunload", function (e) {
			if (ST.adjustments.length) {
				try {
					localStorage.setItem(LS, JSON.stringify(dump()))
				} catch (er) {}
			}
		})
	}

	/* ---------------- 启动 ---------------- */
	function init() {
		if (!Core || !Read || !Write) {
			alert("脚本未完整加载，请确认 lib-read.js / lib-core.js / lib-write.js / lib-demo.js 与 index.html 在同一目录。")
			return
		}
		if (Coa) {
			try {
				Coa.ensure()
			} catch (e) {}
		}
		buildTpl()
		fillTpl()
		bind()
		applyReport()
		renderAll()
		renderPaste()
		try {
			var raw = localStorage.getItem(LS)
			if (raw) restore(JSON.parse(raw), true)
		} catch (e) {}
		if (!ST.accounts.length) $("impText").innerHTML = ""
	}
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init)
	else init()
})()
