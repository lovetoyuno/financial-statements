;(function (root) {
	/* 粘贴解析：词法层。把人工贴进来的「科目 金额 事由」文本拆成结构化条目 */
	var C =
		root.WDCoa ||
		(typeof require !== "undefined" ? require("./lib-coa.js") : null)

	var DIRWORD = /^(借方|贷方|借|贷|Dr|Cr|DR|CR|dr|cr)[:：\s\.、]?/
	var NAMESET = null
	var NAMEMAX = 12

	function fw(s) {
		var out = ""
		for (var i = 0; i < s.length; i++) {
			var c = s.charCodeAt(i)
			if (c === 0x3000) out += " "
			else if (c > 0xff00 && c < 0xff5f) out += String.fromCharCode(c - 0xfee0)
			else out += s.charAt(i)
		}
		return out
	}

	/* 科目名起点索引：用于一行里挤了多条时切分 */
	function names() {
		if (NAMESET) return NAMESET
		NAMESET = {}
		var list = C ? C.all() : []
		for (var i = 0; i < list.length; i++) {
			var n = C.norm(list[i].name)
			if (n.length >= 2 && n.length <= NAMEMAX) NAMESET[n] = true
		}
		return NAMESET
	}

	function isCjk(ch) {
		if (!ch) return false
		var c = ch.charCodeAt(0)
		return c >= 0x2e80 && c <= 0xfaff
	}

	var AMT_RE = /(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g
	var UNIT_AFTER = /^[年月日号季度期份个项条笔人天届%％]/

	/* 在文本里找第一个真正的金额（跳过「7-9月」这类描述数字） */
	function findAmount(text) {
		if (!text) return null
		AMT_RE.lastIndex = 0
		var m
		while ((m = AMT_RE.exec(text))) {
			var s = m.index
			var e = s + m[0].length
			var prev = s > 0 ? text.charAt(s - 1) : ""
			var prev2 = s > 1 ? text.charAt(s - 2) : ""
			var next = e < text.length ? text.charAt(e) : ""
			/* 描述性数字：7-9月、3项、2笔 */
			if (UNIT_AFTER.test(next) && m[0].indexOf(".") < 0 && m[0].length <= 4)
				continue
			/* 紧跟在字母/数字后面（科目编号中间） */
			if (/[0-9A-Za-z]/.test(prev)) continue
			var neg = false
			var isMinus = prev === "-" || prev === "－" || prev === "\u2212" || prev === "—" || prev === "–"
			if (isMinus) {
				/* 中文后的 "-" 多半是科目路径分隔符；但带小数点或千分位的数字更像负数金额 */
				neg = !isCjk(prev2) && prev2 !== "" && prev2 !== ")" && prev2 !== "）"
				if (prev2 === "" || /\s/.test(prev2)) neg = true
				if (prev === "－" || prev === "\u2212") neg = true
			}
			if (prev === "(" || prev === "（") {
				if (next === ")" || next === "）") neg = true
			}
			var val = parseFloat(m[0].replace(/,/g, ""))
			if (!isFinite(val)) continue
			var start = s
			if (isMinus && neg) start = s - 1
			if ((prev === "(" || prev === "（") && neg) start = s - 1
			var end = e
			if (neg && (next === ")" || next === "）")) end = e + 1
			return {
				value: neg ? -val : val,
				start: start,
				end: end,
				text: m[0]
			}
		}
		return null
	}

	/* 待填占位：单独的 - 、—、空 */
	function isPlaceholder(t) {
		return /^[-—–－。.、,，\s]*$/.test(String(t || ""))
	}

	function resolvable(t) {
		if (!C || !t) return false
		var s = String(t).trim()
		if (s.length < 2) return false
		var r = C.resolve(s)
		return !!(r && r.ok)
	}

	/* 无金额时，把「科目 + 事由」切开 */
	function splitAccMemo(text) {
		var t = String(text || "").trim()
		if (!t) return { acc: "", memo: "" }
		var m = t.split(/\t|\s{2,}/)
		if (m.length >= 2) {
			var acc0 = m[0].trim()
			var memo0 = m.slice(1).join(" ").trim()
			if (acc0)
				return { acc: acc0, memo: isPlaceholder(memo0) ? "" : memo0 }
		}
		var parts = t.split(/\s+/)
		if (parts.length >= 2) {
			for (var i = 1; i < parts.length; i++) {
				var head = parts.slice(0, i).join(" ")
				var tail = parts.slice(i).join(" ")
				if (resolvable(head) && !resolvable(tail))
					return {
						acc: head.trim(),
						memo: isPlaceholder(tail) ? "" : tail.trim()
					}
			}
		}
		return { acc: t, memo: "" }
	}

	/* 在金额后的文本里找下一个科目名的起点（行内多条时） */
	function nextAccountStart(text) {
		if (!text) return -1
		var NS = names()
		var norm = C.norm
		for (var i = 0; i < text.length; i++) {
			var ch = text.charAt(i)
			if (!isCjk(ch) && !/[0-9A-Za-z]/.test(ch)) continue
			if (/[0-9]/.test(ch) && /^[0-9]{4,}/.test(text.slice(i))) return i
			for (var L = Math.min(NAMEMAX, text.length - i); L >= 2; L--) {
				var sub = norm(text.substr(i, L))
				if (NS[sub]) return i
			}
		}
		return -1
	}

	/*
	 * 安全切分：只有当后面还有金额（说明真的挤了下一条）且候选文本能被
	 * 识别为科目时才切。这样「计提安全生产费」「收取银行存款利息」「备用金」
	 * 这类带有科目名的摘要不会被误认为新分录行。
	 */
	function smartCut(after) {
		if (!after) return -1
		if (!findAmount(after)) return -1
		var from = 0
		var tries = 0
		while (tries++ < 8) {
			var rel = nextAccountStart(after.slice(from))
			if (rel < 0) return -1
			var abs = from + rel
			var seg = after.slice(abs)
			var am2 = findAmount(seg)
			var cand = (am2 ? seg.slice(0, am2.start) : seg)
				.replace(/[\s、,，:：\-—–－]+$/, "")
				.trim()
			if (resolvable(cand)) return abs
			var sp = splitAccMemo(cand)
			if (sp.acc && resolvable(sp.acc)) return abs
			from = abs + 1
		}
		return -1
	}

	/* 把一行（可能挤了多条）拆为条目序列 */
	function tokenizeLine(line) {
		var out = []
		var rest = fw(String(line || "")).trim()
		var guard = 0
		while (rest && guard++ < 200) {
			var dir = ""
			var dm = rest.match(DIRWORD)
			if (dm) {
				dir = /贷|Cr|CR|cr/.test(dm[1]) ? "贷" : "借"
				rest = rest.slice(dm[0].length).trim()
			}
			var am = findAmount(rest)
			if (!am) {
				var sp = splitAccMemo(rest)
				if (sp.acc && !isPlaceholder(sp.acc))
					out.push({
						accText: sp.acc,
						amount: null,
						memo: sp.memo,
						dir: dir,
						raw: rest
					})
				break
			}
			var before = rest.slice(0, am.start)
			var after = rest.slice(am.end)
			var accText = before.replace(/[\s、,，:：]+$/, "").trim()
			accText = accText.replace(/[-—–－]+$/, "").trim()
			var cut = smartCut(after)
			var memo = (cut < 0 ? after : after.slice(0, cut))
				.replace(/^[\s、,，:：\-—–－]+/, "")
				.replace(/[\s、,，:：]+$/, "")
				.trim()
			if (isPlaceholder(memo)) memo = ""
			if (!accText && out.length) {
				/* 金额前面没有科目：归给上一条（如金额写到下一行） */
				var last = out[out.length - 1]
				if (last.amount == null) last.amount = am.value
				if (!last.memo) last.memo = memo
			} else if (accText) {
				var sp2 = splitAccMemo(accText)
				var acc2 = sp2.acc
				var memo2 = sp2.memo ? sp2.memo : ""
				out.push({
					accText: acc2,
					amount: am.value,
					memo: memo || memo2,
					dir: dir,
					raw: rest.slice(0, am.end)
				})
			}
			rest = (cut < 0 ? "" : after.slice(cut)).trim()
		}
		return out
	}

	root.WDPasteBase = {
		fw: fw,
		findAmount: findAmount,
		isPlaceholder: isPlaceholder,
		splitAccMemo: splitAccMemo,
		nextAccountStart: nextAccountStart,
		smartCut: smartCut,
		tokenizeLine: tokenizeLine,
		names: names,
		coa: function () {
			return C
		}
	}
	if (typeof module !== "undefined" && module.exports)
		module.exports = root.WDPasteBase
})(typeof globalThis !== "undefined" ? globalThis : this)
;(function (root) {
	var B =
		root.WDPasteBase ||
		(typeof require !== "undefined" ? require("./lib-paste-p1.js") : null)
	var C = B.coa()

	function num(v) {
		var n = typeof v === "number" ? v : parseFloat(v)
		return isFinite(n) ? n : 0
	}
	function r2(v) {
		return Math.round(num(v) * 100) / 100
	}

	/* 摘要规则库：按「借方一级 → 贷方一级」自动写摘要 */
	var RULES = [
		["5601", "2202", "暂估合同成本，暂列应付工程款"],
		["5601", "4301", "计提安全生产费（专项储备）"],
		["5601", "2211", "分配职工薪酬计入合同成本"],
		["5601", "2241", "计入合同成本（待付款项）"],
		["5601", "1271", "计入合同成本（内部往来）"],
		["5601", "6604", "研发费用暂并入合同成本"],
		["1122", "1414", "列批复工程量（合同结算-价款结算）"],
		["6401", "5601", "确认主营业务成本，结转合同履约成本"],
		["1414", "6001", "确认主营业务收入（合同结算-收入结转）"],
		["6602", "1271", "列上缴上级管理费"],
		["2701", "6603", "计提长期应付款折现（冲减贴现息）"],
		["6603", "1002", "银行手续费 / 账户维护费"],
		["1002", "6603", "收取银行存款利息"],
		["6801", "2221", "计提企业所得税"],
		["6801", "2901", "计提递延所得税负债（折现额）"],
		["4301", "1410", "安全防护材料报耗（动用专项储备）"],
		["4301", "1403", "安全材料报耗（动用专项储备）"],
		["2241", "1271", "社保公积金转内部往来"],
		["2241", "2241", "代扣代缴款项内部转列"],
		["2211", "2241", "应付职工薪酬转其他应付款"],
		["2211", "1271", "单位社保转内部往来"],
		["1002", "1221", "收回备用金"],
		["6403", "2221", "计提印花税及附加税费"],
		["2221", "2221", "列转增值税进项、销项"],
		["6604", "5601", "研发费用与合同成本重分类"],
		["1221", "1002", "备用金报销 / 往来款支付"]
	]

	function topOf(code) {
		var r = C.byCode(code)
		return r ? r.topCode : String(code || "")
	}
	function tailName(code) {
		var r = C.byCode(code)
		return r ? r.name : String(code || "")
	}

	/* 自动摘要：先查规则库，不命中则用「借方 → 贷方」 */
	function autoMemo(lines) {
		var dr = lines.filter(function (l) {
			return l.dir === "借"
		})
		var cr = lines.filter(function (l) {
			return l.dir === "贷"
		})
		if (!dr.length || !cr.length) {
			var one = (dr[0] || cr[0] || {}).code
			return one ? tailName(one) + "调整" : "调整"
		}
		var dt = topOf(dr[0].code)
		var ct = topOf(cr[0].code)
		for (var i = 0; i < RULES.length; i++)
			if (RULES[i][0] === dt && RULES[i][1] === ct) return RULES[i][2]
		function uniq(arr) {
			var seen = {}
			var out = []
			arr.forEach(function (l) {
				var n = tailName(l.code)
				if (!seen[n]) {
					seen[n] = 1
					out.push(n)
				}
			})
			return out.slice(0, 3).join("、")
		}
		return uniq(dr) + " → " + uniq(cr)
	}

	/* 找借贷切分点：前 k 条合计 == 后面合计 */
	function splitPoint(items) {
		var n = items.length
		if (n < 2) return -1
		var pre = [0]
		for (var i = 0; i < n; i++)
			pre.push(pre[i] + Math.abs(num(items[i].amount)))
		var total = pre[n]
		if (total <= 0.005) return -1
		for (var k = 1; k < n; k++)
			if (Math.abs(pre[k] - (total - pre[k])) < 0.005) return k
		return -1
	}

	/* 子集配平：应对借贷交错排列（如“确认收入、成本”一次写 5 行） */
	function subsetSplit(items) {
		var n = items.length
		if (n < 2 || n > 16) return null
		var cents = []
		var total = 0
		for (var i = 0; i < n; i++) {
			var c = Math.round(Math.abs(num(items[i].amount)) * 100)
			cents.push(c)
			total += c
		}
		if (total <= 0 || total % 2 !== 0) return null
		var half = total / 2
		for (var mask = 1; mask < 1 << n; mask += 2) {
			var s = 0
			for (var j = 0; j < n; j++) if (mask & (1 << j)) s += cents[j]
			if (s !== half) continue
			var out = []
			var dr = 0
			for (var k2 = 0; k2 < n; k2++) {
				var isDr = !!(mask & (1 << k2))
				out.push(isDr)
				if (isDr) dr++
			}
			if (dr === n) continue
			return out
		}
		return null
	}

	/* 负数（红字）两种写法都支持：
	   ① 整条分录代数和为 0 —— 同方向红字冲销，保留负号；
	   ② 其他情形 —— 负数等价于反方向正数，取绝对值并把方向翻转。 */
	function assignDirs(items) {
		var how = assignDirsRaw(items)
		items.forEach(function (it) {
			if (it.flip) it.dir = it.dir === "贷" ? "借" : "贷"
		})
		return how
	}
	function assignDirsRaw(items) {
		var explicit = false
		var hasNeg = false
		items.forEach(function (it) {
			if (it.dir) explicit = true
			if (num(it.amount) < 0) hasNeg = true
		})
		if (hasNeg) {
			var tot = 0
			items.forEach(function (it) {
				tot += num(it.amount)
			})
			if (Math.abs(tot) < 0.005) {
				var d0 = ""
				items.forEach(function (it) {
					if (it.dir && !d0) d0 = it.dir
				})
				items.forEach(function (it) {
					it.dir = it.dir || d0 || "借"
					it.red = num(it.amount) < 0
				})
				return "red"
			}
			items.forEach(function (it) {
				if (num(it.amount) < 0) {
					it.amount = Math.abs(num(it.amount))
					it.flip = true
				}
			})
		}
		if (explicit) {
			items.forEach(function (it, i) {
				if (!it.dir) it.dir = i === 0 ? "借" : "贷"
			})
			return "explicit"
		}
		var k = splitPoint(items)
		if (k > 0) {
			items.forEach(function (it, i) {
				it.dir = i < k ? "借" : "贷"
			})
			return "balance"
		}
		var ss = subsetSplit(items)
		if (ss) {
			items.forEach(function (it, i) {
				it.dir = ss[i] ? "借" : "贷"
			})
			return "subset"
		}
		items.forEach(function (it, i) {
			it.dir = i === 0 ? "借" : "贷"
		})
		return "guess"
	}

	/* 无空行时的自动分组：已配平或 0 金额模板成对后另起一条 */
	function regroup(items) {
		var groups = []
		var cur = []
		for (var i = 0; i < items.length; i++) {
			if (cur.length >= 2) {
				var zeroAll = cur.every(function (x) {
					return !num(x.amount)
				})
				if (splitPoint(cur) > 0 || zeroAll) {
					groups.push(cur)
					cur = []
				}
			}
			cur.push(items[i])
		}
		if (cur.length) groups.push(cur)
		return groups
	}

	function blocksOf(text) {
		var t = B.fw(String(text || "")).replace(/\r\n?/g, "\n")
		var hasBlank = /\n[ \t]*\n/.test(t)
		var raws = hasBlank ? t.split(/\n[ \t]*\n+/) : [t]
		var out = []
		raws.forEach(function (bt) {
			var items = []
			bt.split("\n").forEach(function (ln) {
				items = items.concat(B.tokenizeLine(ln))
			})
			if (items.length) out.push(items)
		})
		if (hasBlank) return { groups: out, auto: false }
		var flat = out.length ? out[0] : []
		return { groups: regroup(flat), auto: true }
	}

	/* 自定义明细科目：挂到匹配到的父级下，编号为「父编号.序号」 */
	/* 底稿编号优先：科目大全是现行版，旧底稿里同名科目的编号可能不同，
	 * 一律按导入的底稿编号走，避免白白新增一行。*/
	/* 一级科目编号（前 4 位） */
	function topOf(code) {
		return String(code || "").slice(0, 4)
	}
	function sheetCode(ctx, name, refCode) {
		if (!ctx.sheet || !name) return ""
		var hit = ctx.sheet.byName[C.norm(name)]
		if (!hit) return ""
		/* 「应收账款-工程款」不能因为底稿里有个同名的
		 * 「应付账款-工程款」就被换成后者：必须同一个一级科目 */
		if (refCode && topOf(hit) !== topOf(refCode)) return ""
		return hit
	}
	function resolveAcc(text, ctx) {
		var r = C.resolve(text)
		/* v7：只认一级科目 —— 不管用户写的是几级明细，一律归到前 4 位一级科目 */
		if (r && r.ok) {
			var tc = topOf(r.kind === "exact" ? r.code : r.parentCode)
			var trec = tc ? C.byCode(tc) : null
			if (trec)
				return {
					ok: true,
					code: tc,
					name: trec.name,
					path: trec.name,
					how: r.kind === "exact" ? r.how : r.how + "-归一级",
					ambiguous: !!r.ambiguous
				}
		}
		if (!r || !r.ok)
			return { ok: false, text: text, cands: (r && r.cands) || [] }
		if (r.kind === "exact") {
			var nm = tailName(r.code)
			var code = r.code
			var how = r.how
			if (ctx.sheet && !ctx.sheet.byCode[code]) {
				var sc = sheetCode(ctx, nm, code)
				if (sc) {
					code = sc
					how = "sheet-code"
				}
			}
			return {
				ok: true,
				code: code,
				name: nm,
				path: C.pathOf(r.code),
				how: how,
				ambiguous: !!r.ambiguous
			}
		}
		var shd = sheetCode(ctx, r.detailName, r.parentCode)
		if (shd)
			return {
				ok: true,
				code: shd,
				name: r.detailName,
				path: C.pathOf(r.parentCode) + "-" + r.detailName,
				how: "sheet-code"
			}
		var key = r.parentCode + "|" + r.detailName
		var code = ctx.childMap[key]
		if (!code) {
			var seq = 1
			while (C.byCode(r.parentCode + "." + seq)) seq++
			code = r.parentCode + "." + seq
			C.addRec(code, r.detailName, r.parentCode, true)
			ctx.childMap[key] = code
			ctx.newAccounts.push({
				code: code,
				name: r.detailName,
				parentCode: r.parentCode,
				path: C.pathOf(code)
			})
		}
		return {
			ok: true,
			code: code,
			name: r.detailName,
			path: C.pathOf(code),
			how: "custom-child",
			isNew: true
		}
	}

	/*
	 * 主入口。text：粘贴的内容（每条调整之间空一行）
	 * 返回 {adjustments, groups, newAccounts, stats, issues}
	 * adjustments 中的行只带 code，由调用方 syncAdjKeys() 挂回底稿科目
	 */
	function parse(text, opts) {
		C.build()
		var o = opts || {}
		var sheet = null
		if (o.accounts && o.accounts.length) {
			sheet = { byCode: {}, byName: {} }
			o.accounts.forEach(function (a) {
				if (!a || !a.code) return
				var cd = String(a.code)
				sheet.byCode[cd] = true
				var k = C.norm(a.name || "")
				if (!k) return
				if (sheet.byName[k] === undefined) sheet.byName[k] = cd
				else if (sheet.byName[k] !== cd) sheet.byName[k] = ""
			})
		}
		var ctx = { childMap: {}, newAccounts: [], sheet: sheet }
		var res = blocksOf(text)
		var adjustments = []
		var groups = []
		var issues = []
		var seq = num(o.startNo) || 1
		res.groups.forEach(function (items, gi) {
			var how = assignDirs(items)
			var lines = []
			var unresolved = 0
			var title = ""
			items.forEach(function (it) {
				var ra = resolveAcc(it.accText, ctx)
				if (it.memo && !title) title = it.memo
				if (!ra.ok) {
					unresolved++
					issues.push({
						level: "error",
						group: gi + 1,
						text: "科目无法识别：「" + it.accText + "」，请在卡片里手动选择",
						cands: ra.cands
					})
				}
				lines.push({
					code: ra.ok ? ra.code : "",
					name: ra.ok ? ra.name : it.accText,
					path: ra.ok ? ra.path : "",
					dir: it.dir,
					amount: r2(num(it.amount)),
					memo: it.memo || "",
					srcText: it.accText,
					isNewAcc: !!ra.isNew,
					ambiguous: !!ra.ambiguous,
					placeholder: !num(it.amount)
				})
			})
			var sumDr = 0
			var sumCr = 0
			lines.forEach(function (l) {
				if (l.dir === "借") sumDr += l.amount
				else sumCr += l.amount
			})
			var diff = r2(sumDr - sumCr)
			var gen = autoMemo(lines)
			var finalTitle = title || gen
			lines.forEach(function (l) {
				if (!l.memo) l.memo = gen
			})
			if (Math.abs(diff) > 0.005 && (sumDr || sumCr))
				issues.push({
					level: "error",
					group: gi + 1,
					text:
						"第 " +
						(gi + 1) +
						" 条借贷不相等：借 " +
						sumDr.toFixed(2) +
						" / 贷 " +
						sumCr.toFixed(2)
				})
			if (!sumDr && !sumCr)
				issues.push({
					level: "warn",
					group: gi + 1,
					text: "第 " + (gi + 1) + " 条金额为空，已作为待填模板导入"
				})
			if (how === "guess" && (sumDr || sumCr))
				issues.push({
					level: "warn",
					group: gi + 1,
					text: "第 " + (gi + 1) + " 条无法自动配平，已按「首行借、其余贷」处理，请核对方向"
				})
			groups.push({
				no: seq,
				title: finalTitle,
				lines: lines,
				sumDr: r2(sumDr),
				sumCr: r2(sumCr),
				diff: diff,
				balanced: Math.abs(diff) < 0.005,
				how: how,
				unresolved: unresolved
			})
			adjustments.push({
				id: "p" + Date.now().toString(36) + "_" + seq,
				title: finalTitle,
				note: "粘贴导入",
				lines: lines.map(function (l) {
					return {
						code: l.code,
						name: l.name,
						dir: l.dir,
						amount: l.amount,
						memo: l.memo
					}
				})
			})
			seq++
		})
		return {
			adjustments: adjustments,
			groups: groups,
			newAccounts: ctx.newAccounts,
			issues: issues,
			auto: res.auto,
			stats: {
				groups: groups.length,
				lines: groups.reduce(function (a, g) {
					return a + g.lines.length
				}, 0),
				balanced: groups.filter(function (g) {
					return g.balanced
				}).length,
				newAccounts: ctx.newAccounts.length
			}
		}
	}

	var API = {
		parse: parse,
		autoMemo: autoMemo,
		splitPoint: splitPoint,
		subsetSplit: subsetSplit,
		assignDirs: assignDirs,
		blocksOf: blocksOf,
		RULES: RULES
	}
	root.WDPaste = API
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)
