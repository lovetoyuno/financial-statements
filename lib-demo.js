/* ============================================================
 * lib-demo.js — 内置示例（2019 年 9 月季报底稿的完整调整分录）
 * 用于：①新手上手演示  ②引擎回归测试（结果必须完全平）
 * ============================================================ */
;(function (root) {
	"use strict"

	// t = 科目编码（优先）或科目名称
	var DEMO = [
		{
			title: "补提暂估合同成本（在途未入账部分）",
			note: "暂估数需减去后面已单独计入合同成本的数（折旧 20,744.97 + 人工费 277,639.99）",
			lines: [
				{ t: "560102001", dir: "借", amount: 14464422.35, memo: "暂估合同成本 14,762,807.31 减已计入部分" },
				{ t: "2202", dir: "贷", amount: 14464422.35, memo: "暂估应付工程款" },
			],
		},
		{
			title: "计提安全生产费（专项储备）",
			note: "按产值计提，计入合同成本",
			lines: [
				{ t: "560102001", dir: "借", amount: 902129.85, memo: "安全生产费" },
				{ t: "430101", dir: "贷", amount: 902129.85, memo: "专项储备-计提" },
			],
		},
		{
			title: "分配应付职工薪酬至合同成本",
			note: "应付职工薪酬若为借方余额，需将二级科目借方余额相加后进行分配",
			lines: [
				{ t: "560102001", dir: "借", amount: 787849.22, memo: "分配人工费" },
				{ t: "2211", dir: "贷", amount: 787849.22, memo: "冲平应付职工薪酬借方余额" },
			],
		},
		{
			title: "列计业主批复工程量（价款结算）",
			note: "批复收入不含税 60,141,990.00",
			lines: [
				{ t: "1122", dir: "借", amount: 60141990, memo: "应收业主工程款" },
				{ t: "141402", dir: "贷", amount: 60141990, memo: "合同结算-价款结算" },
			],
		},
		{
			title: "结转批复成本（确认合同成本）",
			note: "《合同毛利确认表》批复成本",
			lines: [
				{ t: "6401", dir: "借", amount: 51940128.35, memo: "主营业务成本" },
				{ t: "560102099", dir: "贷", amount: 51940128.35, memo: "合同履约成本-结转" },
			],
		},
		{
			title: "确认批复收入",
			note: "内部总分包 15% + 高新部分 85%",
			lines: [
				{ t: "141401", dir: "借", amount: 60141990, memo: "合同结算-收入结转" },
				{ t: "6001", dir: "贷", amount: 9021298.5, memo: "内部总分包收入 15%" },
				{ t: "6001", dir: "贷", amount: 51120691.5, memo: "高新收入 85%" },
			],
		},
		{
			title: "银行存款利息收入（回单未入账）",
			note: "银行对账单已收到，凭证未生成",
			lines: [
				{ t: "1002", dir: "借", amount: 10.28, memo: "存款利息" },
				{ t: "6603", dir: "贷", amount: 10.28, memo: "冲减财务费用" },
			],
		},
		{
			title: "农行账户维护费、手续费",
			note: "在途银行手续费",
			lines: [
				{ t: "6603", dir: "借", amount: 500, memo: "账户维护费" },
				{ t: "6603", dir: "借", amount: 357, memo: "手续费" },
				{ t: "1002", dir: "贷", amount: 857, memo: "银行扣收" },
			],
		},
		{
			title: "7-9 月临设/设备折旧费",
			note: "未出完账部分，计入合同成本",
			lines: [
				{ t: "560102001", dir: "借", amount: 20744.97, memo: "折旧费" },
				{ t: "2241", dir: "贷", amount: 20744.97, memo: "其他应付款-内部单位" },
			],
		},
		{
			title: "代扣代缴社保（项目部）",
			note: "个人部分 + 单位部分",
			lines: [
				{ t: "2241", dir: "借", amount: 120931.63, memo: "个人社保" },
				{ t: "2211", dir: "借", amount: 254840.58, memo: "单位社保" },
				{ t: "2241", dir: "贷", amount: 375772.21, memo: "应付社保合计" },
			],
		},
		{
			title: "代扣代缴社保（局本部）",
			note: "局代发部分",
			lines: [
				{ t: "2241", dir: "借", amount: 10998.11, memo: "个人社保（局）" },
				{ t: "2211", dir: "借", amount: 22799.41, memo: "单位社保（局）" },
				{ t: "2241", dir: "贷", amount: 33797.52, memo: "应付社保合计（局）" },
			],
		},
		{
			title: "社保（单位部分）分摊计入人工费",
			note: "转入合同成本-人工费",
			lines: [
				{ t: "560102001", dir: "借", amount: 277639.99, memo: "合同成本-人工费" },
				{ t: "2211", dir: "贷", amount: 254840.58, memo: "项目部单位社保" },
				{ t: "2211", dir: "贷", amount: 22799.41, memo: "局单位社保" },
			],
		},
		{
			title: "备用金收回",
			note: "在途单据",
			lines: [
				{ t: "1002", dir: "借", amount: 30000, memo: "退回备用金" },
				{ t: "1221", dir: "贷", amount: 30000, memo: "其他应收款-备用金" },
			],
		},
		{
			title: "长期应付款未确认融资费用摊销（折现）",
			note: "冲减财务费用（原底稿写为借方负数，此处改为贷方正数，效果相同）",
			lines: [
				{ t: "2701", dir: "借", amount: 183211.41, memo: "长期应付款" },
				{ t: "6603", dir: "贷", amount: 183211.41, memo: "财务费用-未确认融资费用" },
			],
		},
		{
			title: "确认递延所得税负债",
			note: "暂时性差异",
			lines: [
				{ t: "6801", dir: "借", amount: 27481.71, memo: "所得税费用-递延" },
				{ t: "2901", dir: "贷", amount: 27481.71, memo: "递延所得税负债" },
			],
		},
		{
			title: "安全防护用品报耗（专项储备使用）",
			note: "使用专项储备冲减低值易耗品",
			lines: [
				{ t: "430102", dir: "借", amount: 1223.31, memo: "专项储备-支出" },
				{ t: "1410", dir: "贷", amount: 1223.31, memo: "低值易耗品" },
			],
		},
		{
			title: "计提本期应交企业所得税",
			note: "需手工填写的数：按应纳税所得额计算",
			lines: [
				{ t: "6801", dir: "借", amount: 700120.64, memo: "所得税费用-当期" },
				{ t: "222114", dir: "贷", amount: 700120.64, memo: "应交税费-应交企业所得税" },
			],
		},
		{
			title: "应付职工薪酬转其他应付款",
			note: "代发工资未发部分",
			lines: [
				{ t: "2211", dir: "借", amount: 112195.6, memo: "应付职工薪酬" },
				{ t: "2241", dir: "贷", amount: 112195.6, memo: "其他应付款" },
			],
		},
		{
			title: "研发支出结转研发费用",
			note: "原底稿是直接把「研发支出期末余额」加到 I 列研发费用里，此处改为正规分录，效果一致且可追溯",
			lines: [
				{ t: "6604", dir: "借", amount: 7114661.02, memo: "研发费用" },
				{ t: "5301", dir: "贷", amount: 7114661.02, memo: "研发支出" },
			],
		},
	]

	// 期望值（默认口径：季报累计 + 方向重分类开）
	// 默认口径（季报累计 + 按一级科目净额分类）下的预期结果
	var EXPECT = {
		asset: 508059379.56,
		liab: 486617485.25,
		equity: 21441894.31,
		diff: 0,
	}

	function build(accounts, core) {
		var out = []
		DEMO.forEach(function (d, i) {
			var lines = []
			d.lines.forEach(function (ln) {
				var acc = core.findAccount(accounts, ln.t)
				lines.push({ key: acc ? acc.key : null, dir: ln.dir, amount: ln.amount, memo: ln.memo, want: ln.t })
			})
			out.push({ id: "demo" + (i + 1), title: d.title, note: d.note, lines: lines })
		})
		return out
	}

	var API = { DEMO: DEMO, EXPECT: EXPECT, build: build }
	root.WDDemo = API
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)
