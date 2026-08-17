;(function () {
	"use strict"
	var Core = window.WDCore,
		Read = window.WDRead,
		Write = window.WDWrite,
		Demo = window.WDDemo
	var LS = "wd-worksheet-v1"
	var CATS = Core.CAT_LIST || [Core.CAT.ASSET, Core.CAT.LIAB, Core.CAT.EQUITY, Core.CAT.REV, Core.CAT.EXP, Core.CAT.NONE]
	var BASES = [
		["auto", "自动"],
		["end", "期末余额"],
		["cum", "本期累计发生额"],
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
		options: { mode: "quarter", pres: "net" },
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
		$("selMode").value = ST.options.mode || "quarter"
		$("selPres").value = ST.options.pres || "net"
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
			ST.meta = { title: layout.meta.title || "科目余额表", period: layout.meta.period || "", entity: layout.meta.entity || "" }
			ST.accounts = Core.buildAccounts(sh.rows, layout)
			if (!ST.accounts.length) throw new Error("识别到表头但没有数据行，请检查数据起始行")
			$("mTitle").value = ST.meta.title
			$("mPeriod").value = ST.meta.period
			$("mEntity").value = ST.meta.entity
			$("impInfo").classList.remove("hide")
			renderImport()
			renderMapping()
			recompute()
			toast("已导入 " + ST.accounts.length + " 个科目")
			return true
		} catch (e) {
			toast("导入失败：" + (e && e.message ? e.message : e), true)
			return false
		}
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
		ST.calc = Core.compute({ accounts: ST.accounts, adjustments: ST.adjustments, options: ST.options })
		renderAll()
		save()
	}
	function renderAll() {
		renderDash()
		renderAccTable()
		renderAdjList()
		renderCheck()
		$("expName").textContent = ST.accounts.length ? "文件名：" + Write.fileName({ meta: ST.meta }) : ""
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
		$("kDiffSub").textContent = T.ok ? "✓ 平衡，底稿没做错" : "✗ 不平衡，还有项没加进去"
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
			h += '<td class="name' + ind + '">' + esc(a.name) + (a.hasChildren ? '<span class="tag">含下级</span>' : "") + "</td>"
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
		inp.value = cur ? cur.code + "  " + cur.name : ""
		if (!cur && leg.code) inp.value = leg.code
		if (!cur) inp.className = "err"
		var idx = -1,
			hits = []
		function draw(q) {
			q = (q || "").trim().toLowerCase()
			hits = ST.accounts
				.filter(function (a) {
					if (a.cat === Core.CAT.NONE) return false
					if (!q) return true
					return (a.code || "").toLowerCase().indexOf(q) >= 0 || (a.name || "").toLowerCase().indexOf(q) >= 0
				})
				.slice(0, 60)
			list.innerHTML = ""
			if (!hits.length) {
				list.innerHTML = '<div class="muted" style="padding:8px 9px">没找到科目</div>'
				return
			}
			hits.forEach(function (a, i) {
				var d = mk("div", i === idx ? "sel" : "")
				d.innerHTML = '<span class="cd">' + esc(a.code) + "</span><span>" + esc(a.name) + "</span><em>" + esc(a.cat) + (a.hasChildren ? " · 含下级" : "") + "</em>"
				d.onmousedown = function (ev) {
					ev.preventDefault()
					choose(a)
				}
				list.appendChild(d)
			})
		}
		function choose(a) {
			leg.key = a.key
			leg.code = a.code
			leg.name = a.name
			inp.value = a.code + "  " + a.name
			inp.className = ""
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
				inp.value = a ? a.code + "  " + a.name : inp.value
				inp.className = a ? "" : "err"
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
				var a = Core.findAccount(ST.accounts, l.acc)
				adj.lines.push({ key: a ? a.key : null, code: a ? a.code : "", dir: l.dir, amount: "", memo: l.memo || "" })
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

	/* ---------------- 常用模板 ---------------- */
	var TPL = [
		{ title: "补提暂估合同成本", note: "暂估数需要减去后面已计入「合同成本」的数", lines: [{ acc: "合同成本", dir: "借", memo: "暂估工程量" }, { acc: "应付账款", dir: "贷", memo: "暂估应付" }] },
		{ title: "计提企业所得税", note: "季度预缴口径", lines: [{ acc: "所得税费用", dir: "借", memo: "季度所得税" }, { acc: "应交税费", dir: "贷", memo: "应交企业所得税" }] },
		{ title: "确认批复收入", note: "根据已批复工程量确认收入", lines: [{ acc: "合同结算", dir: "借", memo: "批复工程量" }, { acc: "主营业务收入", dir: "贷", memo: "确认收入" }] },
		{ title: "结转主营业务成本", note: "与批复收入配比结转", lines: [{ acc: "主营业务成本", dir: "借", memo: "结转成本" }, { acc: "结转", dir: "贷", memo: "合同成本结转" }] },
		{ title: "列报批复工程量（列转）", note: "未生成列转凭证的补录", lines: [{ acc: "应收账款", dir: "借", memo: "已报验工程量" }, { acc: "价款结算", dir: "贷", memo: "价款结算" }] },
		{ title: "分配应付职工薪酬", note: "应付职工薪酬若为借方余额，需将二级科目借方数相加后分配", lines: [{ acc: "合同成本", dir: "借", memo: "分配人工费" }, { acc: "应付职工薪酬", dir: "贷", memo: "冲平借方余额" }] },
		{ title: "计提安全生产费", note: "按产值计提专项储备", lines: [{ acc: "合同成本", dir: "借", memo: "计提安全生产费" }, { acc: "专项储备", dir: "贷", memo: "提取" }] },
		{ title: "计提本季度折旧", note: "固定资产 / 临设摊销", lines: [{ acc: "合同成本", dir: "借", memo: "7-9 月折旧" }, { acc: "其他应付款", dir: "贷", memo: "折旧" }] },
		{ title: "银行利息 / 手续费", note: "银行对账单未入账部分", lines: [{ acc: "银行存款", dir: "借", memo: "存款利息" }, { acc: "财务费用", dir: "贷", memo: "利息收入" }] },
		{ title: "备用金收回 / 报销", note: "其他应收款清理", lines: [{ acc: "银行存款", dir: "借", memo: "收回备用金" }, { acc: "其他应收款", dir: "贷", memo: "冲平借款" }] },
		{ title: "递延所得税", note: "暂时性差异", lines: [{ acc: "所得税费用", dir: "借", memo: "递延所得税" }, { acc: "递延所得税负债", dir: "贷", memo: "确认负债" }] },
		{ title: "空白调整（自己填）", note: "", lines: [{ acc: "", dir: "借", memo: "" }, { acc: "", dir: "贷", memo: "" }] },
	]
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
		fillTpl()
		bind()
		renderAll()
		try {
			var raw = localStorage.getItem(LS)
			if (raw) restore(JSON.parse(raw), true)
		} catch (e) {}
		if (!ST.accounts.length) $("impText").innerHTML = ""
	}
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init)
	else init()
})()
