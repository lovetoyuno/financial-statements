;(function(root){
	var raw = "1002\t银行存款\t\n1122\t应收账款\t\n1123\t预付账款\t\n1221\t其他应收款\t\n1231\t坏账准备\t\n1403\t原材料\t\n1414\t合同结算\t\n1531\t长期应收款\t\n1601\t固定资产\t\n1602\t累计折旧\t\n2202\t应付账款\t\n2211\t应付职工薪酬\t\n2221\t应交税费\t\n2241\t其他应付款\t\n2701\t长期应付款\t\n4103\t本年利润\t\n4104\t利润分配\t\n4301\t专项储备\t\n5301\t研发支出\t\n5601\t合同履约成本\t\n6001\t主营业务收入\t\n6051\t其他业务收入\t\n6117\t其他收益\t\n6401\t主营业务成本\t\n6403\t税金及附加\t\n6602\t管理费用\t\n6603\t财务费用\t"
	var API = { raw: raw, source: "常用一级科目", count: 27 }
	root.WDCoaCommon = API
	if (typeof module !== "undefined" && module.exports) module.exports = API
})(typeof globalThis !== "undefined" ? globalThis : this)
