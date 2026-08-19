;(function (root) {
	/* 科目库：全量明细科目树 + 名称解析。数据来自 coa-data.js（2488 条系统科目 + 4 条自定义） */
	var DATA =
		root.WDCoaData ||
		(typeof require !== "undefined" ? require("./coa-data.js") : null)

	var LIST = []
	var BY_CODE = {}
	var BY_PATH = {}
	var BY_TAIL = {}
	var TOP = []
	var built = false

	/* 常用简称 → 科目编号。仅用于末级名有歧义、或项目上惯用叫法的情况 */
	var ALIAS = {
		"合同成本": "5601",
		"暂估合同成本": "5601",
		"合同履约成本": "5601",
		"工程施工": "5601",
		"间接费用": "5601",
		"结转": "5601",
		"人工费": "5601",
		"价款结算": "1414",
		"收入结转": "1414",
		"合同结算": "1414",
		"质量保证金": "1414",
		"工程款": "1122",
		"进度款": "1122",
		"内部往来": "1271",
		"企业所得税": "2221",
		"应交企业所得税": "2221",
		"增值税": "2221",
		"应交增值税": "2221",
		"待转销项税额": "2221",
		"印花税": "2221",
		"专项储备": "4301",
		"安全生产费": "4301",
		"上级管理费": "6602",
		"当期所得税费用": "6801",
		"递延所得税费用": "6801",
		"所得税费用": "6801",
		"代扣代缴个人款": "2241",
		"单位往来款": "2241",
		"内部资金占用": "2241",
		"贴现息": "6603",
		"应付款项折现": "6603",
		"折现额": "2701"
	}

	function fullwidth(s) {
		var out = ""
		for (var i = 0; i < s.length; i++) {
			var c = s.charCodeAt(i)
			if (c === 0x3000) out += " "
			else if (c > 0xff00 && c < 0xff5f) out += String.fromCharCode(c - 0xfee0)
			else out += s.charAt(i)
		}
		return out
	}

	/* 归一化：全角转半角、去空白、统一分隔符为 "-" */
	function norm(s) {
		s = fullwidth(String(s == null ? "" : s))
		s = s.replace(/[\s\u00a0]+/g, "")
		s = s.replace(/[—–－ー~～\/\\>》›»·、|]+/g, "-")
		s = s.replace(/-{2,}/g, "-")
		s = s.replace(/^-+|-+$/g, "")
		return s
	}

	function segsOf(s) {
		var t = norm(s)
		if (!t) return []
		return t.split("-").filter(function (x) {
			return x !== ""
		})
	}

	function build() {
		if (built) return
		built = true
		var raw = DATA && DATA.raw ? DATA.raw : ""
		var custom = {}
		String((DATA && DATA.customCodes) || "")
			.split(",")
			.forEach(function (c) {
				if (c) custom[c] = true
			})
		var lines = raw.split("\n")
		var stack = []
		for (var i = 0; i < lines.length; i++) {
			var ln = lines[i]
			if (!ln) continue
			var p = ln.indexOf("|")
			if (p < 0) continue
			var code = ln.slice(0, p).trim()
			var name = ln.slice(p + 1).trim()
			if (!code || !name) continue
			if (!/^[0-9A-Za-z.]+$/.test(code)) continue /* 跳过「1小计」等汇总行 */
			while (stack.length && code.indexOf(stack[stack.length - 1].code) !== 0)
				stack.pop()
			var parent = stack.length ? stack[stack.length - 1] : null
			var rec = {
				code: code,
				name: name,
				level: stack.length,
				parentCode: parent ? parent.code : "",
				topCode: parent ? parent.topCode : code,
				path: parent ? parent.path + "-" + name : name,
				kids: [],
				custom: !!custom[code]
			}
			if (BY_CODE[code]) continue
			LIST.push(rec)
			BY_CODE[code] = rec
			var np = norm(rec.path)
			if (!BY_PATH[np]) BY_PATH[np] = rec
			var nn = norm(name)
			if (!BY_TAIL[nn]) BY_TAIL[nn] = []
			BY_TAIL[nn].push(rec)
			if (parent) parent.kids.push(rec)
			else TOP.push(rec)
			stack.push(rec)
		}
	}

	/* 库内补充：集团内部常用但标准科目表未列的科目（编号仅供参考） */
	var EXTRA = [
		["1271", "内部往来", ""]
	]
	var extraDone = false

	function index(rec) {
		LIST.push(rec)
		BY_CODE[rec.code] = rec
		var np = norm(rec.path)
		if (!BY_PATH[np]) BY_PATH[np] = rec
		var nn = norm(rec.name)
		if (!BY_TAIL[nn]) BY_TAIL[nn] = []
		BY_TAIL[nn].push(rec)
	}

	/* 运行时新增科目（库内补充、底稿导入、自定义明细） */
	function addRec(code, name, parentCode, custom) {
		code = String(code == null ? "" : code).trim()
		name = String(name == null ? "" : name).trim()
		if (!code || !name) return null
		if (BY_CODE[code]) return BY_CODE[code]
		var parent = parentCode ? BY_CODE[parentCode] || null : null
		if (!parent && !parentCode) {
			for (var L = code.length - 1; L >= 2; L--) {
				var p = BY_CODE[code.slice(0, L)]
				if (p) {
					parent = p
					break
				}
			}
		}
		var rec = {
			code: code,
			name: name,
			level: parent ? parent.level + 1 : 0,
			parentCode: parent ? parent.code : "",
			topCode: parent ? parent.topCode : code,
			path: parent ? parent.path + "-" + name : name,
			kids: [],
			custom: !!custom
		}
		index(rec)
		if (parent) parent.kids.push(rec)
		else TOP.push(rec)
		return rec
	}

	/* 把导入底稿里的科目并入库，使其可被搜索与粘贴解析命中 */
	function register(list) {
		ensure()
		var added = 0
		;(list || []).forEach(function (a) {
			var code = String((a && a.code) || "").trim()
			var name = String((a && a.name) || "").trim()
			if (!code || !name) return
			if (!/^[0-9A-Za-z.]+$/.test(code)) return
			if (BY_CODE[code]) return
			if (addRec(code, name, "", true)) added++
		})
		return added
	}

	function recalcPath(rec) {
		var par = rec.parentCode ? BY_CODE[rec.parentCode] : null
		rec.path = par ? par.path + "-" + rec.name : rec.name
		for (var i = 0; i < rec.kids.length; i++) recalcPath(rec.kids[i])
	}
	function promote(rec) {
		var nn = norm(rec.name)
		var arr = BY_TAIL[nn]
		if (!arr) {
			BY_TAIL[nn] = [rec]
			return
		}
		var k = arr.indexOf(rec)
		if (k > 0) arr.splice(k, 1)
		if (k !== 0) arr.unshift(rec)
		var np = norm(rec.path)
		BY_PATH[np] = rec
	}
	/* 常用科目表（用户系统实际在用的科目）：同编号以它为准，并在解析 / 搜索时优先 */
	function applyCommon() {
		var src = root.WDCoaCommon
		if (!src || !src.raw) return 0
		var lines = String(src.raw).split("\n")
		var n = 0
		for (var i = 0; i < lines.length; i++) {
			var seg = lines[i].split("\t")
			var code = (seg[0] || "").trim(),
				name = (seg[1] || "").trim(),
				pc = (seg[2] || "").trim()
			if (!code || !name) continue
			var ex = BY_CODE[code]
			if (ex) {
				if (ex.name !== name) {
					ex.name = name
					recalcPath(ex)
				}
				ex.common = true
				promote(ex)
			} else {
				var rec = addRec(code, name, pc, false)
				if (rec) {
					rec.common = true
					promote(rec)
					n++
				}
			}
		}
		var A2 = {
			"间接费用": "5601",
			"合同成本": "5601",
			"结转": "5601",
			"工程施工": "5601",
			"合同履约成本": "5601",
			"工程款": "1122",
			"价款结算": "1414",
			"收入结转": "1414",
			"质量保证金": "1414"
		}
		for (var k in A2) if (BY_CODE[A2[k]]) ALIAS[norm(k)] = A2[k]
		return n
	}
	function ensure() {
		build();
		if (extraDone) return
		extraDone = true
		for (var i = 0; i < EXTRA.length; i++)
			addRec(EXTRA[i][0], EXTRA[i][1], EXTRA[i][2], true)
		applyCommon()
	}

	function byCode(code) {
		ensure()
		if (!code) return null
		var c = String(code).trim()
		return BY_CODE[c] || null
	}

	function top() {
		ensure()
		return TOP
	}

	function all() {
		ensure()
		return LIST
	}

	function children(code) {
		var r = byCode(code)
		return r ? r.kids : []
	}

	/* 某科目下全部后代（含自身），年报明细展开用 */
	function subtree(code) {
		var r = byCode(code)
		if (!r) return []
		var out = []
		;(function walk(n) {
			out.push(n)
			for (var i = 0; i < n.kids.length; i++) walk(n.kids[i])
		})(r)
		return out
	}

	function pathOf(code) {
		var r = byCode(code)
		return r ? r.path : ""
	}

	root.WDCoaBase = {
		build: ensure,
		ensure: ensure,
		addRec: addRec,
		register: register,
		LIST: function () {
			ensure()
			return LIST
		},
		BY_CODE: function () {
			ensure()
			return BY_CODE
		},
		BY_PATH: function () {
			ensure()
			return BY_PATH
		},
		BY_TAIL: function () {
			ensure()
			return BY_TAIL
		},
		ALIAS: ALIAS,
		norm: norm,
		segsOf: segsOf,
		byCode: byCode,
		top: top,
		all: all,
		children: children,
		subtree: subtree,
		pathOf: pathOf
	}
	if (typeof module !== "undefined" && module.exports)
		module.exports = root.WDCoaBase
})(typeof globalThis !== "undefined" ? globalThis : this)
;(function (root) {
	var B =
		root.WDCoaBase ||
		(typeof require !== "undefined" ? require("./lib-coa-p1.js") : null)
	var norm = B.norm
	var segsOf = B.segsOf

	/* 判断 segs 是否为 path 段序列的有序子序列（允许用户省略中间层） */
	function subseq(need, have) {
		var i = 0
		for (var j = 0; j < have.length && i < need.length; j++) {
			if (have[j] === need[i]) i++
		}
		return i === need.length
	}

	function segsOfRec(rec) {
		return norm(rec.path).split("-")
	}

	/*
	 * 把一个人工写的科目文本解析为科目。回退顺序：
	 *   1) 纯编号  2) 完整路径  3) 别名  4) 路径子序列  5) 末级名
	 *   6) 首段定位父级 + 剩余段作为自定义明细
	 * 返回 {ok, kind:"exact"|"child", code?, parentCode?, detailName?, rec?, how, ambiguous?, cands?}
	 */
	function resolve(text) {
		B.build()
		var BY_CODE = B.BY_CODE()
		var BY_PATH = B.BY_PATH()
		var BY_TAIL = B.BY_TAIL()
		var raw = String(text == null ? "" : text).trim()
		if (!raw) return { ok: false, how: "empty", cands: [] }

		/* 1) 纯编号，或「编号 名称」开头 */
		var mCode = raw.match(/^([0-9]{3,12})(?:[\s\-　]|$)/)
		if (mCode && BY_CODE[mCode[1]])
			return {
				ok: true,
				kind: "exact",
				code: mCode[1],
				rec: BY_CODE[mCode[1]],
				how: "code"
			}

		var segs = segsOf(raw)
		if (!segs.length) return { ok: false, how: "empty", cands: [] }
		var joined = segs.join("-")

		/* 2) 完整路径 */
		if (BY_PATH[joined])
			return {
				ok: true,
				kind: "exact",
				code: BY_PATH[joined].code,
				rec: BY_PATH[joined],
				how: "path"
			}

		/* 3) 别名（整串） */
		if (B.ALIAS[joined] && BY_CODE[B.ALIAS[joined]])
			return {
				ok: true,
				kind: "exact",
				code: B.ALIAS[joined],
				rec: BY_CODE[B.ALIAS[joined]],
				how: "alias"
			}

		/* 4) 路径子序列：末段必须相同，取层级最浅的候选 */
		var tail = segs[segs.length - 1]
		var pool = BY_TAIL[tail] || []
		if (pool.length) {
			var hits = pool.filter(function (r) {
				return subseq(segs, segsOfRec(r))
			})
			if (hits.length) {
				hits.sort(function (a, b) {
					return a.level - b.level || a.code.length - b.code.length
				})
				var amb = hits.length > 1 && hits[0].level === hits[1].level
				return {
					ok: true,
					kind: "exact",
					code: hits[0].code,
					rec: hits[0],
					how: segs.length > 1 ? "subpath" : "tail",
					ambiguous: amb,
					cands: amb
						? hits.slice(0, 6).map(function (r) {
								return { code: r.code, path: r.path }
							})
						: undefined
				}
			}
		}

		/* 5) 首段（或最长前缀）定位父级，剩下的当自定义明细 */
		var bestParent = null
		var usedTo = 0
		for (var k = segs.length; k >= 1; k--) {
			var pre = segs.slice(0, k).join("-")
			var cand = BY_PATH[pre] || null
			if (!cand && B.ALIAS[pre] && BY_CODE[B.ALIAS[pre]])
				cand = BY_CODE[B.ALIAS[pre]]
			if (!cand) {
				var p2 = BY_TAIL[segs[k - 1]] || []
				var h2 = p2.filter(function (r) {
					return subseq(segs.slice(0, k), segsOfRec(r))
				})
				h2.sort(function (a, b) {
					return a.level - b.level || a.code.length - b.code.length
				})
				if (h2.length) cand = h2[0]
			}
			if (cand) {
				bestParent = cand
				usedTo = k
				break
			}
		}
		if (bestParent) {
			var rest = segs.slice(usedTo)
			if (!rest.length)
				return {
					ok: true,
					kind: "exact",
					code: bestParent.code,
					rec: bestParent,
					how: "prefix"
				}
			return {
				ok: true,
				kind: "child",
				parentCode: bestParent.code,
				parentRec: bestParent,
				detailName: rest.join("-"),
				how: "custom-child"
			}
		}

		/* 6) 失败：给模糊候选 */
		return { ok: false, how: "none", cands: search(raw, 8) }
	}

	/* 模糊搜索：编号前缀 / 名称包含 / 路径包含，按层级与匹配位置排序 */
	function search(q, limit, opts) {
		B.build()
		var list = B.LIST()
		var o = opts || {}
		var lim = limit || 40
		var nq = norm(q || "")
		var out = []
		if (!nq) {
			for (var i = 0; i < list.length && out.length < lim; i++) {
				var r0 = list[i]
				if (o.maxLevel != null && r0.level > o.maxLevel) continue
				out.push({ rec: r0, score: 0 })
			}
			return out.map(pick)
		}
		for (var j = 0; j < list.length; j++) {
			var r = list[j]
			if (o.maxLevel != null && r.level > o.maxLevel) continue
			var sc = -1
			var np = norm(r.path)
			var nn = norm(r.name)
			if (r.code === nq) sc = 100
			else if (r.code.indexOf(nq) === 0) sc = 90 - r.level
			else if (nn === nq) sc = 80 - r.level
			else if (np === nq) sc = 78 - r.level
			else if (nn.indexOf(nq) === 0) sc = 60 - r.level
			else if (nn.indexOf(nq) > 0) sc = 45 - r.level
			else if (np.indexOf(nq) >= 0) sc = 35 - r.level
			else {
				/* 每个字都在路径里出现（乱序容错） */
				var okAll = nq.length >= 2
				for (var c = 0; c < nq.length && okAll; c++)
					if (np.indexOf(nq.charAt(c)) < 0) okAll = false
				if (okAll) sc = 12 - r.level
			}
			if (sc >= 0) {
				if (r.custom) sc += 40
				else if (r.common) sc += 25
				out.push({ rec: r, score: sc })
			}
		}
		out.sort(function (a, b) {
			return b.score - a.score || a.rec.code.length - b.rec.code.length
		})
		return out.slice(0, lim).map(pick)
	}

	function pick(x) {
		var r = x.rec
		return {
			code: r.code,
			name: r.name,
			path: r.path,
			level: r.level,
			topCode: r.topCode,
			common: !!r.common,
			custom: r.custom
		}
	}

	var API = {
		build: B.build,
		addRec: B.addRec,
		register: B.register,
		all: B.all,
		top: B.top,
		byCode: B.byCode,
		children: B.children,
		subtree: B.subtree,
		pathOf: B.pathOf,
		norm: norm,
		segsOf: segsOf,
		resolve: resolve,
		search: search,
		count: function () {
			return B.LIST().length
		}
	}
	root.WDCoa = API
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)
