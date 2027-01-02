(function () {
'use strict';
const TXT={
zh:{title:'价格体系',subtitle:'按国家、品牌和销售渠道维护独立价格方案',scheme:'价格方案',newScheme:'新增价格方案',blankScheme:'新建空白方案',copyScheme:'复制已有方案',copySource:'选择要复制的方案',copySourcePlaceholder:'请选择已有价格方案',copySchemeHelp:'复制费用字段、类目适用范围、字段顺序、冻结列和 SRP 公式设置；同国家、品牌复制时保留跨渠道引用。跨国家或品牌复制时，引用字段会转为可手动维护字段，SRP 引用会清空，需要在新方案重新配置；不复制 SKU 手工价格、费用值和 WAC 数据。',copyAndCreate:'复制并新建',copySchemeEmpty:'暂无可复制的价格方案',copySourceRequired:'请选择要复制的价格方案',copySchemeCreated:'价格方案复制成功',copySchemeReferenceWarning:'{count} 个跨渠道引用字段已转为手动维护字段，请在新方案重新配置。',copySchemeSrpReferenceWarning:'来源方案的 SRP 引用已清空，请在新方案重新配置 SRP。',copyFieldsReferenceWarning:'{count} 个引用字段已转为手动维护字段，请在目标方案重新配置。',copyFieldsSrpReferenceWarning:'来源 SRP 引用未复制，请在目标方案重新配置 SRP。',fields:'费用字段设置',fieldOrderTitle:'字段顺序',fieldOrderHint:'按住左侧手柄拖动，调整字段在价格表中的列顺序。',fieldVisibilityCount:'显示 {visible} / {total} 列',systemColumns:'系统字段',feeFields:'费用字段',systemColumnsHint:'系统自动生成或同步的指标列，可单独隐藏，不影响底层数据。',showAllFields:'全部显示',hideField:'隐藏字段',showField:'显示字段',fieldVisibilityHint:'系统指标和费用字段都可以单独隐藏；自定义费用字段支持拖动排序。隐藏只影响当前方案的列表和 Excel 导出，不影响公式计算。',copyFields:'从其他方案复制',copyFieldsTitle:'从其他方案复制字段',copyFieldsSource:'来源价格方案',copyFieldsSourcePlaceholder:'请选择来源方案',copyFieldsLoading:'正在读取来源字段…',copyFieldsEmpty:'该方案暂无可复制字段',copyFieldsNoOtherSchemes:'没有其他可用价格方案',copyFieldsHint:'选择要复制的字段。公式依赖的费用字段会自动一并复制；公式引用 SRP 时使用目标方案自己的 SRP，不会覆盖目标方案的 SRP 设置。目标方案已有同编码字段会跳过，不会覆盖。SKU 手动费用值和来源方案的 WAC 数值不会复制；自动同步字段会按目标方案重新同步系统数据，显示/隐藏状态会沿用来源方案。同国家、品牌复制时保留引用；跨国家或品牌复制时，引用字段转为可手动维护字段，SRP 引用不会带入，需在目标方案重新配置。',copyFieldsSelectAll:'全选',copyFieldsDeselectAll:'取消全选',copyFieldsSelected:'已选择 {count} 个字段',copyFieldsAlreadyExists:'目标方案已有',copyFieldsConfirm:'确认复制',copyFieldsResult:'复制完成：新增 {count} 个字段',copyFieldsAutoIncluded:'自动补齐依赖字段 {count} 个',copyFieldsSkipped:'跳过 {count} 个已存在或不兼容字段',copyFieldsSkippedNames:'跳过字段：{names}',freezeTo:'冻结至',freezeNone:'不冻结',freezeSaved:'冻结列设置已保存',freezeHint:'冻结所选字段及其左侧所有列。',fieldEditorHint:'设置字段名称、类型及适用范围。保存后将应用于当前价格方案。',fieldTypeChangeWarning:'更改字段类型或自动同步来源会清除现有公式、引用或手动维护设置。确认继续吗？',basicInfo:'基础信息',scopeInfo:'适用范围',calculationInfo:'计算设置',systemField:'系统字段',saving:'正在保存…',savingOrder:'正在保存顺序…',orderSaved:'字段顺序已保存',fieldCount:'个字段',formula:'SRP 计算公式',history:'历史版本',viewChanges:'查看修改',changeDetails:'变更详情',changeSummary:'变更汇总',settingsChanges:'设置变更',skuDataChanges:'SKU 数据变更',changeType:'变更类型',changeTarget:'对象',beforeValue:'修改前',afterValue:'修改后',noChanges:'该版本未检测到实际数据变化。',initialVersion:'初始版本（无前一版本）',compareWith:'对比版本',previousPage:'上一页',nextPage:'下一页',page:'页',totalItems:'共 {count} 项',fieldAdded:'新增字段',fieldRemoved:'删除字段',fieldUpdated:'修改字段',fieldChanges:'字段变更',schemeUpdated:'方案设置',status:'状态',manualValue:'手动费用',srpValue:'SRP',landingCost:'Landing Cost',added:'新增',removed:'删除',updated:'修改',import:'导入 Excel',export:'导出 Excel',save:'保存修改',saved:'保存成功',loading:'正在加载价格数据…',emptyTitle:'还没有价格方案',emptyHint:'先建立国家、品牌和销售渠道对应的价格方案，再维护 SKU 价格。',country:'国家',brand:'品牌',platform:'销售渠道',shop:'店铺',currency:'价格币种',category:'类目',sku:'SKU 编码',stock:'库存数量',forecastAvg:'{days}天月均总销量',salesPeriod:'总销量',salesContribution:'销量变化贡献占比',salesPeriodDialog:'选择销量统计日期',salesPeriodStart:'开始日期',salesPeriodEnd:'结束日期',salesPeriodEmpty:'未选择',salesPeriodStartPlaceholder:'选择开始日期',salesPeriodEndPlaceholder:'选择结束日期',salesPeriodClear:'清空日期',salesPeriodDone:'完成',salesPeriodNew:'新增',availableTurnover:'当前可用周转',projectedWac:'预估 WAC',projectedWacCardTitle:'预估 WAC 详情',projectedWacSectionCurrent:'当前状态',projectedWacSectionArrival:'到货预测',projectedWacSectionResult:'结果',projectedWacBatchLabel:'批次',projectedWacArrivalDateLabel:'到货日',projectedWacNoBatchDetails:'暂无可展示的到货批次',projectedWacCostSourceLabel:'成本字段',projectedWacUnavailable:'暂不可估',projectedWacNoBatch:'没有可用的在途批次及预计到货日期',projectedWacMissingForecast:'缺少订单预测总预测',projectedWacMissingCost:'未找到新货 Landing Cost 计算字段',projectedWacMissingCurrentWac:'现有库存缺少已确认 WAC',projectedWacCurrencyMismatch:'新货 Landing Cost 与当前 WAC 币种不一致',projectedWacCostNotApplicable:'新货 Landing Cost 字段不适用于该 SKU 类目',projectedWacCostFormulaError:'新货 Landing Cost 公式计算失败',projectedWacCostError:'新货 Landing Cost 无法读取或计算',projectedWacBatchCount:'{count} 批在途',projectedWacForecastLabel:'订单预测总月均',projectedWacHistoryLabel:'90 天日销量分布',projectedWacDemandLabel:'到货前预测销量',projectedWacRemainingLabel:'到货前剩余库存',projectedWacIncomingLabel:'本批到货数量',projectedWacAfterLabel:'本批到货后 WAC',projectedWacCurrentStockLabel:'当前库存',projectedWacCurrentCostLabel:'当前 WAC',projectedWacIncomingCostLabel:'新货 Landing Cost',projectedWacFinalLabel:'全部批次到货后预估 WAC',projectedWacFinalStockLabel:'全部批次到货后预计库存',projectedWacUnmetLabel:'断货期间未满足预测销量',projectedWacIncompleteBatch:'在途批次缺少预计到货日期或可确认数量',projectedWacUnestimatedLabel:'未纳入批次（缺少预计到货日期或数量）',daysSinceInbound:'距上次入库 {days} 天',daysSinceInboundUnknown:'距上次入库 未知',daysSinceInboundHeader:'距上次入库天数',sortHint:'点击排序：降序 / 升序 / 默认',srp:'SRP',noData:'当前品牌暂无 SKU 主数据',noFields:'尚未设置费用字段，可先添加需要维护的价格项目。',add:'新增',edit:'编辑',delete:'删除',cancel:'取消',confirm:'确认',close:'关闭',fieldName:'字段名称',fieldKey:'字段编码',fieldType:'字段类型',unit:'显示单位',displayFormat:'单元格格式',decimalPlaces:'小数位数',formatAuto:'自动',formatAmount:'金额',formatNumber:'数字',formatPercent:'百分比',amount:'金额',percent:'百分比',number:'数值',calc:'公式计算',reference:'引用其他方案字段',referenceType:'引用字段',referenceSourceScheme:'来源方案',referenceSourceField:'引用字段',referenceHelp:'系统按相同 SKU 自动匹配来源方案的对应字段；当前方案重新加载时自动读取最新值。引用保留来源币种，不自动换汇。',referencePreview:'引用预览',referenceLoading:'正在加载来源字段…',referenceNoFields:'来源方案没有可引用字段。',referenceNoSchemes:'当前国家和品牌下没有其他销售渠道方案。',switchChannel:'切换销售渠道',addChannel:'新增销售渠道方案',syncWacField:'\u81ea\u52a8\u540c\u6b65 WAC',syncWacFieldHelp:'\u5f00\u542f\u540e\uff0c\u7cfb\u7edf\u6309 SKU\u3001\u56fd\u5bb6\u548c\u54c1\u724c\u81ea\u52a8\u5339\u914d\u6700\u65b0\u6709\u6548\u4e14\u5df2\u786e\u8ba4\u7684 WAC\uff1b\u8be5\u5b57\u6bb5\u81ea\u52a8\u66f4\u65b0\uff0c\u4e0d\u9700\u8981\u624b\u52a8\u7ef4\u62a4\u3002',syncQuotationField:'自动同步报价',syncQuotationFieldHelp:'开启后，系统按品牌和 SKU 自动匹配报价管理中最新的报价；保留每个 SKU 的原始币种，不进行汇率换算，并按币种符号显示。',quoteSource:'报价自动同步',quoteCurrency:'报价币种',wacSource:'WAC\u81ea\u52a8\u540c\u6b65',allCategoriesHelp:'\u4e0d\u9009\u62e9\u5177\u4f53\u7c7b\u76ee\u65f6\uff0c\u9ed8\u8ba4\u5168\u90e8\u9002\u7528\u3002',selectAllCategories:'全选',percentSettings:'百分比设置',defaultPercent:'默认百分比',batchApplyPercent:'批量应用到已匹配 SKU',percentBatchHint:'批量应用后，将为当前适用范围内的 SKU 填入该百分比；之后仍可在价格列表中按 SKU 单独修改。',percentRequired:'请输入有效的非负百分比。',percentApplied:'百分比已批量应用到适用 SKU',noPercentSkus:'当前适用范围内没有可更新的 SKU。',formulaText:'计算公式',categoryFormulaRules:'按类目配置计算公式',addCategoryRule:'新增类目规则',previewCategoryFormula:'校验并预览',categoryFormulaEmpty:'当前品牌没有可配置的产品类目，请先维护 SKU 主数据类目。',categoryFormulaPreviewEmpty:'填写公式后点击校验并预览。',categoryFormulaPreviewOk:'公式校验通过',allCategories:'适用全部类目',categoryScope:'适用类目',formulaHelp:'支持 +、-、*、/、括号、百分号及 MIN()/MAX()/ROUND()；公式开头可选写 =。例如 ROUND(srp*0.97,0) 可将结果四舍五入为整数；ROUND(srp,2) 保留两位小数。百分比字段按 8 录入 8%，公式引用时系统自动换算为 0.08，无需手动 /100。',formulaFields:'可用字段',formulaRulesTitle:'公式规则',addFormulaRule:'新增公式',copyFormulaRule:'复制',formulaRuleLabel:'公式',formulaText:'计算公式',formulaApplyCategories:'适用类目',formulaApplyCategoriesHint:'选择该计算公式要应用的产品类目，可多选。',searchCategories:'搜索类目',clearCategories:'清空',selectedCount:'已选',selectedCategories:'已选类目',formulaAppliedToCategories:'该公式将应用于以上',chooseFormulaCategories:'请选择该公式的适用类目',formulaEnterHint:'填写公式后点击校验并预览。',formulaValidating:'正在校验并预览…',formulaValidPreview:'校验通过',formulaValidationFailed:'公式校验失败',formulaRequired:'请先填写计算公式。',formulaRuleIncomplete:'每条公式规则都需要填写公式并至少选择一个适用类目。',formulaCategoryDuplicate:'类目被多个公式规则重复选择，请调整适用类目。',formulaCategoryAssigned:'该类目已分配给其他公式规则。',noFormulaRules:'尚未添加公式规则，请点击「新增公式」。',noProductCategories:'暂无产品类目。',formulaBaseFields:'基础数据字段',formulaFeeFields:'其他费用字段',formulaPriceFields:'价格字段',formulaNoFeeFields:'当前没有其他费用字段',formulaOperators:'运算符',formulaFunctions:'函数',formulaPreviewHint:'输入公式后自动校验；预览使用当前价格方案首个 SKU 的实际数据。',formulaPreviewValid:'公式校验通过',formulaPreviewResult:'预览结果',formulaPreviewSample:'预览 SKU',formulaPreviewEmpty:'请输入公式，系统会自动校验并预览。',formulaPreviewNoSku:'当前没有 SKU 数据，按 0 值预览。',formulaPreviewError:'公式错误',formulaBuilderHint:'点击字段、函数或运算符即可插入公式。字段以不可拆分标签显示，点击标签上的 × 删除；红色标签表示当前方案不存在该字段，需要删除或替换。数字和运算符可直接编辑。',formulaMissingField:'当前价格方案不存在这些字段，请删除红色标签或使用当前方案中的字段替换。',systemLandingCost:'系统 Landing Cost',srpManualHint:'可直接在列表修改 SRP。手动填写会覆盖公式计算；清空后恢复公式值。',srpReferenceManualHint:'手动填写会覆盖引用值；清空后恢复来源字段的引用结果。',skuMasterPurchasePriceRmb:'SKU主数据采购价 RMB',skuMasterPurchasePriceUsd:'SKU主数据采购价 USD',standardPurchasePrice:'标准采购价',latestConfirmedWac:'最新确认 WAC',wacMissingStatus:'待补成本',quoteMissingStatus:'缺少报价',quoteMissingFieldStatus:'缺少 {field} 报价',referenceMissingStatus:'引用字段缺失',customsRate:'参考关税税率',inventoryQty:'库存数量',liveExchangeRate:'实时汇率',currentExchangeRate:'当前汇率',formulaFxNote:'公式包含“实时汇率”时，系统会从库存总表同步汇率，并在对应列表表头下显示币种对和汇率。',multipleFxRates:'多币种',formulaEmpty:'留空表示暂不计算 SRP。',version:'版本',restore:'恢复此版本',importHint:'Excel \u6a21\u677f\u5305\u542b SKU\u3001SRP \u548c\u624b\u52a8\u8d39\u7528\u5b57\u6bb5\uff1bWAC \u6765\u6e90\u5b57\u6bb5\u7531\u7cfb\u7edf\u81ea\u52a8\u66f4\u65b0\uff0c\u5e93\u5b58\u6570\u91cf\u81ea\u52a8\u540c\u6b65\u3002',importDone:'Excel 导入完成',exportDone:'Excel 已导出',unsaved:'有未保存的修改，确定切换方案吗？',discardChanges:'有未保存修改，继续操作会丢弃这些修改。是否继续？',schemeCreated:'价格方案创建成功',fieldSaved:'费用字段已保存',reloadFieldData:'重新加载数据',formulaSaved:'SRP 公式已保存',restored:'历史版本已恢复',noHistory:'暂无历史版本',stop:'停用方案',stopConfirm:'确定停用该价格方案？停用后不会出现在方案列表中。',actions:'操作',deleteScheme:'删除方案',deleteSchemeTitle:'删除价格方案',deleteSchemeConfirm:'确定要永久删除这个价格方案吗？',deleteSchemeWarning:'该方案关联的 SKU 价格、费用字段、WAC 成本关联及历史版本都会被删除；原始 WAC 历史记录不会受影响。此操作不可恢复。',schemeDeleted:'价格方案已删除',selectCountry:'请选择国家',selectBrand:'请选择品牌',enterPlatform:'请输入销售渠道名称',fieldKeyHint:'仅英文小写字母、数字和下划线，例如 platform_fee',saveFailed:'保存失败',skuRequired:'Excel 中找不到 SKU 编码列',missingCategories:'个 SKU 尚未在 SKU 主数据维护类目，按类目匹配费用时请先补齐类目',landingCost:'Landing Cost',selectWac:'\u9009\u62e9 WAC',wacHistory:'WAC \u5386\u53f2\u8bb0\u5f55',noWacHistory:'\u8be5 SKU \u6ca1\u6709\u53ef\u7528\u7684\u5df2\u786e\u8ba4 WAC \u5386\u53f2\u8bb0\u5f55',latest:'\u6700\u65b0',choose:'\u4f7f\u7528\u6b64 WAC',current:'\u5f53\u524d\u4f7f\u7528',clearLandingCost:'\u6e05\u9664 Landing Cost',warehouse:'\u4ed3\u5e93',ciNo:'CI \u7f16\u53f7',confirmedAt:'\u786e\u8ba4\u65f6\u95f4',inboundDate:'\u5165\u5e93\u65e5\u671f',manualSrp:'\u624b\u52a8\u5bfc\u5165',formulaSrp:'\u516c\u5f0f\u8ba1\u7b97',syncWac:'WAC \u6279\u91cf\u540c\u6b65',syncWacTitle:'Landing Cost \u6279\u91cf\u540c\u6b65',syncWacDesc:'\u6309\u5f53\u524d\u4ef7\u683c\u65b9\u6848\u7684\u56fd\u5bb6\u548c\u54c1\u724c\uff0c\u6309 SKU \u5339\u914d WAC \u5386\u53f2\u8bb0\u5f55\uff0c\u5e76\u4f7f\u7528\u6bcf\u4e2a SKU \u6700\u65b0\u7684\u6709\u6548 WAC\u3002\u672a\u5339\u914d\u7684 SKU \u4fdd\u7559\u539f\u503c\u3002',matched:'\u5339\u914d\u6210\u529f',unmatched:'\u672a\u5339\u914d',willUpdate:'\u5c06\u66f4\u65b0',unchanged:'\u65e0\u9700\u66f4\u65b0',unmatchedSamples:'\u672a\u5339\u914d SKU',noWacMatch:'\u6ca1\u6709\u627e\u5230\u53ef\u7528 WAC\uff0c\u4e0d\u4f1a\u4fee\u6539\u73b0\u6709 Landing Cost\u3002',syncWacDone:'WAC \u6279\u91cf\u540c\u6b65\u5b8c\u6210',downloadTemplate:'\u4e0b\u8f7d\u5bfc\u5165\u6a21\u677f',templateInstructions:'\u586b\u5199\u8bf4\u660e',templateSku:'SKU \u7f16\u7801\u7531\u7cfb\u7edf\u63d0\u4f9b\uff0c\u8bf7\u52ff\u4fee\u6539\u3002',templateSrp:'\u586b\u5199 SRP \u548c\u9002\u7528\u7c7b\u76ee\u7684\u8d39\u7528\u5b57\u6bb5\uff1b\u7559\u7a7a\u8868\u793a\u4e0d\u4fee\u6539\u3002',templateLanding:'Landing Cost \u4e0d\u901a\u8fc7 Excel \u5bfc\u5165\uff1b\u52fe\u9009\u4e86 WAC \u81ea\u52a8\u540c\u6b65\u7684\u5b57\u6bb5\u7531\u7cfb\u7edf\u66f4\u65b0\u3002',templateStock:'\u7c7b\u76ee\u4ec5\u4f9b\u53c2\u8003\uff1b\u5e93\u5b58\u81ea\u52a8\u540c\u6b65\uff0c\u4e0d\u9700\u8981\u586b\u5199\u3002'},
en:{title:'Price System',subtitle:'Maintain separate pricing schemes by country, brand and sales channel',scheme:'Pricing Scheme',newScheme:'New Scheme',blankScheme:'Create Blank Scheme',copyScheme:'Copy Existing Scheme',copySource:'Choose a scheme to copy',copySourcePlaceholder:'Select an existing pricing scheme',copySchemeHelp:'Copies fee fields, category scopes, field order, frozen-column settings and SRP formulas. Cross-channel references are kept only when country and brand match; otherwise reference fields become editable manual fields and an SRP reference is cleared for reconfiguration. SKU-specific prices, fee values and WAC data are not copied.',copyAndCreate:'Copy & Create',copySchemeEmpty:'No pricing schemes available to copy',copySourceRequired:'Select a pricing scheme to copy',copySchemeCreated:'Pricing scheme copied',copySchemeReferenceWarning:'{count} cross-channel reference fields were converted to editable manual fields. Reconfigure them in the new scheme.',copySchemeSrpReferenceWarning:'The source SRP reference was cleared. Configure SRP again in the new scheme.',copyFieldsReferenceWarning:'{count} reference fields were converted to editable manual fields. Reconfigure them in the target scheme.',copyFieldsSrpReferenceWarning:'The source SRP reference was not copied. Configure SRP again in the target scheme.',fields:'Fee Fields',fieldOrderTitle:'Field Order',fieldOrderHint:'Drag the handle on the left to change the column order in the price table.',fieldVisibilityCount:'Showing {visible} / {total} columns',systemColumns:'System Columns',feeFields:'Fee Fields',systemColumnsHint:'System-generated or synced metrics. Hiding them does not affect the underlying data.',showAllFields:'Show all',hideField:'Hide field',showField:'Show field',fieldVisibilityHint:'System metrics and fee fields can be hidden individually. Custom fee fields can be reordered by dragging. Hiding affects this scheme’s table and Excel export only; formulas remain unchanged.',copyFields:'Copy Fields from Another Scheme',copyFieldsTitle:'Copy Fields from Another Scheme',copyFieldsSource:'Source Pricing Scheme',copyFieldsSourcePlaceholder:'Select a source scheme',copyFieldsLoading:'Loading source fields…',copyFieldsEmpty:'This scheme has no fields to copy',copyFieldsNoOtherSchemes:'No other pricing schemes are available',copyFieldsHint:'Select the fields to copy. Missing fee-field dependencies are added automatically. Formulas that reference SRP use the destination scheme SRP; source SRP settings are not imported or overwritten. Fields with keys already in the target scheme are skipped and never overwritten. SKU-specific manual fee values and source-scheme WAC values are not copied; auto-sync fields are refreshed from their system sources for the target scheme, and visibility settings are carried over. References are kept only when country and brand match; otherwise reference fields become editable manual fields and an SRP reference is not imported.',copyFieldsSelectAll:'Select all',copyFieldsDeselectAll:'Deselect all',copyFieldsSelected:'{count} fields selected',copyFieldsAlreadyExists:'Already in target',copyFieldsConfirm:'Copy Fields',copyFieldsResult:'Copy complete: {count} fields added',copyFieldsAutoIncluded:'{count} formula dependency fields added automatically',copyFieldsSkipped:'{count} existing or incompatible fields skipped',copyFieldsSkippedNames:'Skipped fields: {names}',freezeTo:'Freeze through',freezeNone:'None',freezeSaved:'Frozen columns saved',freezeHint:'Freeze the selected column and all columns to its left.',fieldEditorHint:'Set the field name, type and applicable categories. Changes apply to this pricing scheme.',fieldTypeChangeWarning:'Changing the field type or automatic sync source will replace its existing formula, reference, or manually maintained configuration. Continue?',basicInfo:'Basic Information',scopeInfo:'Applicable Scope',calculationInfo:'Calculation Settings',systemField:'System Field',saving:'Saving…',savingOrder:'Saving order…',orderSaved:'Field order saved',fieldCount:'fields',formula:'SRP Formula',history:'Version History',viewChanges:'View Changes',changeDetails:'Change Details',changeSummary:'Change Summary',settingsChanges:'Settings Changes',skuDataChanges:'SKU Data Changes',changeType:'Change Type',changeTarget:'Item',beforeValue:'Before',afterValue:'After',noChanges:'No actual data changes were detected in this version.',initialVersion:'Initial version (no previous version)',compareWith:'Compared with version',previousPage:'Previous',nextPage:'Next',page:'Page',totalItems:'{count} items',fieldAdded:'Field added',fieldRemoved:'Field removed',fieldUpdated:'Field updated',fieldChanges:'Field changes',schemeUpdated:'Scheme settings',status:'Status',manualValue:'Manual Fee',srpValue:'SRP',landingCost:'Landing Cost',added:'Added',removed:'Removed',updated:'Updated',import:'Import Excel',export:'Export Excel',save:'Save Changes',saved:'Saved successfully',loading:'Loading price data…',emptyTitle:'No pricing scheme yet',emptyHint:'Create a scheme for a country, brand and sales channel before maintaining SKU prices.',country:'Country',brand:'Brand',platform:'Sales Channel',shop:'Shop',currency:'Currency',category:'Category',sku:'SKU',stock:'Stock Qty',forecastAvg:'{days}-Day Avg Monthly Sales · All Channels',salesPeriod:'Total Sales',salesContribution:'Sales Change Contribution',salesPeriodDialog:'Select sales date range',salesPeriodStart:'Start date',salesPeriodEnd:'End date',salesPeriodEmpty:'Not selected',salesPeriodStartPlaceholder:'Select start date',salesPeriodEndPlaceholder:'Select end date',salesPeriodClear:'Clear dates',salesPeriodDone:'Done',salesPeriodNew:'New',availableTurnover:'Current Available Turnover',projectedWac:'Projected WAC',projectedWacCardTitle:'Projected WAC Details',projectedWacSectionCurrent:'Current Status',projectedWacSectionArrival:'Arrival Forecast',projectedWacSectionResult:'Result',projectedWacBatchLabel:'Batch',projectedWacArrivalDateLabel:'Arrival Date',projectedWacNoBatchDetails:'No arrival batch details to display',projectedWacCostSourceLabel:'Cost field',projectedWacUnavailable:'Not available',projectedWacNoBatch:'No inbound batches with an ETA',projectedWacMissingForecast:'Total order forecast is missing',projectedWacMissingCost:'New Landing Cost field not found',projectedWacMissingCurrentWac:'Current stock has no confirmed WAC',projectedWacCurrencyMismatch:'New Landing Cost currency differs from current WAC',projectedWacCostNotApplicable:'New Landing Cost field does not apply to this SKU category',projectedWacCostFormulaError:'New Landing Cost formula failed',projectedWacCostError:'New Landing Cost could not be resolved',projectedWacBatchCount:'{count} inbound batches',projectedWacForecastLabel:'Total order forecast monthly average',projectedWacHistoryLabel:'90-day daily sales distribution',projectedWacDemandLabel:'Forecast demand before arrival',projectedWacRemainingLabel:'Remaining stock before arrival',projectedWacIncomingLabel:'Incoming quantity',projectedWacAfterLabel:'WAC after this arrival',projectedWacCurrentStockLabel:'Current stock',projectedWacCurrentCostLabel:'Current WAC',projectedWacIncomingCostLabel:'New Landing Cost',projectedWacFinalLabel:'Projected WAC after all arrivals',projectedWacFinalStockLabel:'Projected stock after all arrivals',projectedWacUnmetLabel:'Unfulfilled demand during stockout',projectedWacIncompleteBatch:'An inbound batch is missing an ETA or confirmed quantity',projectedWacUnestimatedLabel:'Excluded batch (missing ETA or quantity)',daysSinceInbound:'Last inbound {days} days ago',daysSinceInboundUnknown:'Last inbound date unknown',daysSinceInboundHeader:'Days Since Last Inbound',sortHint:'Click to sort: descending / ascending / default',srp:'SRP',noData:'No SKU master data for this brand',noFields:'No fee fields configured. Add the price items you need to maintain.',add:'Add',edit:'Edit',delete:'Delete',cancel:'Cancel',confirm:'Confirm',close:'Close',fieldName:'Field Name',fieldKey:'Field Key',fieldType:'Field Type',unit:'Display Unit',displayFormat:'Cell Format',decimalPlaces:'Decimal Places',formatAuto:'Auto',formatAmount:'Amount',formatNumber:'Number',formatPercent:'Percentage',amount:'Amount',percent:'Percentage',number:'Number',calc:'Formula',reference:'Reference Another Scheme Field',referenceType:'Reference',referenceSourceScheme:'Source Scheme',referenceSourceField:'Referenced Field',referenceHelp:'The system matches the source field by the same SKU and reads the latest value whenever this scheme is loaded. The source currency is preserved; no FX conversion is applied.',referencePreview:'Reference Preview',referenceLoading:'Loading source fields…',referenceNoFields:'No fields are available in the source scheme.',referenceNoSchemes:'No other sales-channel schemes exist for this country and brand.',switchChannel:'Switch Sales Channel',addChannel:'Add Sales Channel Scheme',syncWacField:'Sync WAC automatically',syncWacFieldHelp:'When enabled, the system matches the latest valid confirmed WAC by SKU, country and brand. This field updates automatically and does not need manual maintenance.',syncQuotationField:'Sync Latest Quotation Automatically',syncQuotationFieldHelp:'When enabled, the latest quote in Quotation Management is matched by brand and SKU. The original currency is retained and shown with its currency symbol; no FX conversion is applied.',quoteSource:'Quotation auto-sync',quoteCurrency:'Quote currency',wacSource:'WAC auto sync',formulaText:'Formula',categoryFormulaRules:'Formula Rules by Category',addCategoryRule:'Add Category Rule',previewCategoryFormula:'Validate & Preview',categoryFormulaEmpty:'No product categories are available. Maintain categories in SKU master first.',categoryFormulaPreviewEmpty:'Enter a formula, then validate and preview it.',categoryFormulaPreviewOk:'Formula validated',allCategories:'Apply to all categories',categoryScope:'Applicable Categories',allCategoriesHelp:'Leave blank to apply to all categories.',selectAllCategories:'Select all',percentSettings:'Percentage Settings',defaultPercent:'Default Percentage',batchApplyPercent:'Apply to matched SKUs',percentBatchHint:'Apply this percentage to SKUs in the current scope. You can still edit each SKU separately in the price list.',percentRequired:'Enter a valid non-negative percentage.',percentApplied:'Percentage applied to applicable SKUs',noPercentSkus:'No SKUs match the current scope.',formulaHelp:'Supports +, -, *, /, parentheses, %, MIN(), MAX() and ROUND(). A leading = is optional. Example: ROUND(srp*0.97,0) rounds to a whole number; ROUND(srp,2) keeps two decimal places. Percentage fields store 8 for 8%; the formula engine automatically converts them to 0.08 when referenced. Do not divide by 100 manually.',formulaFields:'Available Fields',formulaRulesTitle:'Formula Rules',addFormulaRule:'Add Formula',copyFormulaRule:'Copy',formulaRuleLabel:'Formula',formulaText:'Formula',formulaApplyCategories:'Applicable Categories',formulaApplyCategoriesHint:'Choose the product categories this formula applies to. Multiple selections are allowed.',searchCategories:'Search categories',clearCategories:'Clear',selectedCount:'Selected',selectedCategories:'Selected Categories',formulaAppliedToCategories:'This formula applies to',chooseFormulaCategories:'Select the categories for this formula.',formulaEnterHint:'Enter a formula, then validate and preview.',formulaValidating:'Validating and previewing…',formulaValidPreview:'Validation passed',formulaValidationFailed:'Formula validation failed',formulaRequired:'Enter a formula first.',formulaRuleIncomplete:'Each formula rule needs an expression and at least one category.',formulaCategoryDuplicate:'A category is selected in multiple formula rules. Please resolve the overlap.',formulaCategoryAssigned:'This category is already assigned to another formula rule.',noFormulaRules:'No formula rules yet. Click “Add Formula”.',noProductCategories:'No product categories.',formulaBaseFields:'Base Data',formulaFeeFields:'Other Fee Fields',formulaPriceFields:'Price Fields',formulaNoFeeFields:'No other fee fields configured',formulaOperators:'Operators',formulaFunctions:'Functions',formulaPreviewHint:'The formula is validated automatically. Preview uses the first SKU in this pricing scheme.',formulaPreviewValid:'Formula is valid',formulaPreviewResult:'Preview result',formulaPreviewSample:'Preview SKU',formulaPreviewEmpty:'Enter a formula to validate and preview it.',formulaPreviewNoSku:'No SKU data; preview uses zero values.',formulaPreviewError:'Formula error',formulaBuilderHint:'Click a field, function, or operator to insert it. Field references appear as indivisible chips; click × to remove one. Red chips are missing from this scheme and must be removed or replaced. Numbers and operators remain editable.',formulaMissingField:'These fields are not available in the current price scheme. Remove the red chips or replace them with fields from this scheme.',systemLandingCost:'System Landing Cost',srpManualHint:'Edit SRP directly in the list. A manual value overrides the formula; clear it to restore the formula result.',srpReferenceManualHint:'A manual value overrides the referenced value; clear it to return to the source field value.',skuMasterPurchasePriceRmb:'SKU Master Purchase Price RMB',skuMasterPurchasePriceUsd:'SKU Master Purchase Price USD',standardPurchasePrice:'Standard Purchase Price',latestConfirmedWac:'Latest Confirmed WAC',wacMissingStatus:'WAC missing',quoteMissingStatus:'Quotation missing',quoteMissingFieldStatus:'Missing {field} quotation',referenceMissingStatus:'Reference missing',customsRate:'Reference Customs Rate',inventoryQty:'Inventory Quantity',liveExchangeRate:'Live Exchange Rate',currentExchangeRate:'Current Exchange Rate',formulaFxNote:'When a formula uses Live Exchange Rate, the rate is synced from Inventory Summary and shown below the corresponding column header.',multipleFxRates:'Multiple currencies',formulaEmpty:'Leave blank to keep SRP calculation disabled.',version:'Version',restore:'Restore this version',importHint:'Use the template for SRP and manual fee fields. WAC-enabled fields are updated automatically from confirmed WAC; stock is synced automatically.',importDone:'Excel import completed',exportDone:'Excel exported',unsaved:'You have unsaved changes. Switch scheme anyway?',discardChanges:'You have unsaved changes. Continuing will discard them. Continue?',schemeCreated:'Pricing scheme created',fieldSaved:'Fee field saved',reloadFieldData:'Reload data',formulaSaved:'SRP formula saved',restored:'Historical version restored',noHistory:'No version history',stop:'Deactivate Scheme',stopConfirm:'Deactivate this pricing scheme? It will no longer appear in the scheme list.',actions:'Actions',deleteScheme:'Delete Scheme',deleteSchemeTitle:'Delete Pricing Scheme',deleteSchemeConfirm:'Are you sure you want to permanently delete this pricing scheme?',deleteSchemeWarning:'All SKU prices, fee fields, WAC cost links and version history for this scheme will be deleted. Original WAC history will not be affected. This action cannot be undone.',schemeDeleted:'Pricing scheme deleted',selectCountry:'Select a country',selectBrand:'Select a brand',enterPlatform:'Enter sales channel name',fieldKeyHint:'Lowercase letters, numbers and underscores only, e.g. platform_fee',saveFailed:'Save failed',skuRequired:'SKU column was not found in Excel',missingCategories:' SKUs have no category in SKU master. Maintain categories before applying category-specific fees.',landingCost:'Landing Cost',selectWac:'Select WAC',wacHistory:'WAC History',noWacHistory:'No confirmed WAC history is available for this SKU',latest:'Latest',choose:'Use this WAC',current:'Current',clearLandingCost:'Clear Landing Cost',warehouse:'Warehouse',ciNo:'CI No.',confirmedAt:'Confirmed At',inboundDate:'Inbound Date',manualSrp:'Manual Import',formulaSrp:'Formula',syncWac:'Sync WAC in Bulk',syncWacTitle:'Bulk Sync Landing Cost',syncWacDesc:'Match WAC history by SKU within this pricing scheme country and brand. The latest valid WAC is used for each SKU. Unmatched SKUs keep their existing values.',matched:'Matched',unmatched:'Unmatched',willUpdate:'To update',unchanged:'Unchanged',unmatchedSamples:'Unmatched SKUs',noWacMatch:'No valid WAC found. Existing Landing Cost values will not be changed.',syncWacDone:'Bulk WAC sync completed',downloadTemplate:'Download Import Template',templateInstructions:'Instructions',templateSku:'SKU codes are generated by the system. Do not edit them.',templateSrp:'Fill in SRP and fee fields applicable to each SKU category. Blank cells are not changed.',templateLanding:'Landing Cost is not imported from Excel. Fields configured for WAC auto sync are updated by the system.',templateStock:'Category is for reference. Stock is synced automatically.'},
id:{title:'Sistem Harga',subtitle:'Kelola skema harga berdasarkan negara, merek, dan saluran penjualan',scheme:'Skema Harga',newScheme:'Skema Baru',blankScheme:'Buat Skema Kosong',copyScheme:'Salin Skema yang Ada',copySource:'Pilih skema untuk disalin',copySourcePlaceholder:'Pilih skema harga yang ada',copySchemeHelp:'Menyalin kolom biaya, cakupan kategori, urutan kolom, pengaturan kolom beku, dan rumus SRP. Referensi antar saluran dipertahankan hanya jika negara dan merek sama; jika berbeda, kolom referensi menjadi kolom manual yang dapat diedit dan referensi SRP dikosongkan untuk diatur ulang. Harga dan nilai biaya per SKU serta data WAC tidak disalin.',copyAndCreate:'Salin & Buat',copySchemeEmpty:'Tidak ada skema harga untuk disalin',copySourceRequired:'Pilih skema harga yang akan disalin',copySchemeCreated:'Skema harga berhasil disalin',copySchemeReferenceWarning:'{count} kolom referensi antar saluran diubah menjadi kolom manual yang dapat diedit. Atur ulang di skema baru.',copySchemeSrpReferenceWarning:'Referensi SRP dari skema sumber dikosongkan. Atur ulang SRP di skema baru.',copyFieldsReferenceWarning:'{count} kolom referensi diubah menjadi kolom manual yang dapat diedit. Atur ulang di skema tujuan.',copyFieldsSrpReferenceWarning:'Referensi SRP dari sumber tidak disalin. Atur ulang SRP di skema tujuan.',fields:'Kolom Biaya',fieldOrderTitle:'Urutan Kolom',fieldOrderHint:'Tarik pegangan di kiri untuk mengubah urutan kolom pada tabel harga.',fieldVisibilityCount:'Menampilkan {visible} / {total} kolom',systemColumns:'Kolom Sistem',feeFields:'Kolom Biaya',systemColumnsHint:'Metrik yang dibuat atau disinkronkan oleh sistem. Menyembunyikannya tidak memengaruhi data sumber.',showAllFields:'Tampilkan semua',hideField:'Sembunyikan kolom',showField:'Tampilkan kolom',fieldVisibilityHint:'Metrik sistem dan kolom biaya dapat disembunyikan satu per satu. Kolom biaya khusus dapat diurutkan dengan menyeret. Penyembunyian hanya memengaruhi tabel dan ekspor Excel skema ini; rumus tetap dihitung.',copyFields:'Salin Kolom dari Skema Lain',copyFieldsTitle:'Salin Kolom dari Skema Lain',copyFieldsSource:'Skema Harga Sumber',copyFieldsSourcePlaceholder:'Pilih skema sumber',copyFieldsLoading:'Memuat kolom sumber…',copyFieldsEmpty:'Tidak ada kolom yang dapat disalin',copyFieldsNoOtherSchemes:'Tidak ada skema harga lain yang tersedia',copyFieldsHint:'Pilih kolom yang ingin disalin. Dependensi kolom biaya pada rumus akan ditambahkan otomatis jika belum ada. Rumus yang menggunakan SRP akan memakai SRP milik skema tujuan; pengaturan SRP dari skema sumber tidak akan disalin atau ditimpa. Kolom dengan kode yang sudah ada di skema tujuan akan dilewati dan tidak ditimpa. Nilai biaya manual per SKU dan nilai WAC dari skema sumber tidak disalin; kolom sinkronisasi otomatis akan diperbarui dari sumber sistem untuk skema tujuan, dan pengaturan tampil/sembunyi mengikuti skema sumber. Referensi dipertahankan hanya jika negara dan merek sama; jika berbeda, kolom referensi menjadi kolom manual dan referensi SRP tidak disalin.',copyFieldsSelectAll:'Pilih semua',copyFieldsDeselectAll:'Batalkan semua',copyFieldsSelected:'{count} kolom dipilih',copyFieldsAlreadyExists:'Sudah ada di tujuan',copyFieldsConfirm:'Salin Kolom',copyFieldsResult:'Penyalinan selesai: {count} kolom ditambahkan',copyFieldsAutoIncluded:'{count} kolom dependensi rumus ditambahkan otomatis',copyFieldsSkipped:'{count} kolom yang sudah ada atau tidak kompatibel dilewati',copyFieldsSkippedNames:'Kolom yang dilewati: {names}',freezeTo:'Bekukan hingga',freezeNone:'Tidak dibekukan',freezeSaved:'Pengaturan kolom beku disimpan',freezeHint:'Bekukan kolom yang dipilih dan semua kolom di sebelah kirinya.',fieldEditorHint:'Atur nama, jenis, dan kategori yang berlaku. Perubahan diterapkan pada skema harga ini.',fieldTypeChangeWarning:'Mengubah jenis kolom atau sumber sinkronisasi otomatis akan mengganti rumus, referensi, atau pengaturan manual yang ada. Lanjutkan?',basicInfo:'Informasi Dasar',scopeInfo:'Cakupan Kategori',calculationInfo:'Pengaturan Perhitungan',systemField:'Kolom Sistem',saving:'Menyimpan…',savingOrder:'Menyimpan urutan…',orderSaved:'Urutan kolom disimpan',fieldCount:'kolom',formula:'Rumus SRP',history:'Riwayat Versi',viewChanges:'Lihat Perubahan',changeDetails:'Detail Perubahan',changeSummary:'Ringkasan Perubahan',settingsChanges:'Perubahan Pengaturan',skuDataChanges:'Perubahan Data SKU',changeType:'Jenis Perubahan',changeTarget:'Objek',beforeValue:'Sebelum',afterValue:'Sesudah',noChanges:'Tidak ada perubahan data aktual pada versi ini.',initialVersion:'Versi awal (tanpa versi sebelumnya)',compareWith:'Dibandingkan dengan versi',previousPage:'Sebelumnya',nextPage:'Berikutnya',page:'Halaman',totalItems:'{count} item',fieldAdded:'Kolom ditambahkan',fieldRemoved:'Kolom dihapus',fieldUpdated:'Kolom diubah',fieldChanges:'Perubahan kolom',schemeUpdated:'Pengaturan skema',status:'Status',manualValue:'Biaya Manual',srpValue:'SRP',landingCost:'Landing Cost',added:'Ditambahkan',removed:'Dihapus',updated:'Diubah',import:'Impor Excel',export:'Ekspor Excel',save:'Simpan Perubahan',saved:'Berhasil disimpan',loading:'Memuat data harga…',emptyTitle:'Belum ada skema harga',emptyHint:'Buat skema berdasarkan negara, merek, platform, dan toko terlebih dahulu.',country:'Negara',brand:'Merek',platform:'Saluran Penjualan',shop:'Toko',currency:'Mata Uang',category:'Kategori',sku:'SKU',stock:'Jumlah Stok',forecastAvg:'Rata-rata bulanan {days} hari · Semua kanal',salesPeriod:'Total Penjualan',salesContribution:'Kontribusi Perubahan Penjualan',salesPeriodDialog:'Pilih rentang tanggal penjualan',salesPeriodStart:'Tanggal mulai',salesPeriodEnd:'Tanggal akhir',salesPeriodEmpty:'Belum dipilih',salesPeriodStartPlaceholder:'Pilih tanggal mulai',salesPeriodEndPlaceholder:'Pilih tanggal akhir',salesPeriodClear:'Hapus tanggal',salesPeriodDone:'Selesai',salesPeriodNew:'Baru',availableTurnover:'Perputaran Stok Tersedia',projectedWac:'Estimasi WAC',projectedWacCardTitle:'Detail Estimasi WAC',projectedWacSectionCurrent:'Status Saat Ini',projectedWacSectionArrival:'Prediksi Kedatangan',projectedWacSectionResult:'Hasil',projectedWacBatchLabel:'Batch',projectedWacArrivalDateLabel:'Tanggal Kedatangan',projectedWacNoBatchDetails:'Tidak ada detail batch kedatangan untuk ditampilkan',projectedWacCostSourceLabel:'Field biaya',projectedWacUnavailable:'Tidak tersedia',projectedWacNoBatch:'Tidak ada batch dalam perjalanan dengan ETA',projectedWacMissingForecast:'Total prediksi pesanan tidak tersedia',projectedWacMissingCost:'Field New Landing Cost tidak ditemukan',projectedWacMissingCurrentWac:'Stok saat ini belum memiliki WAC terkonfirmasi',projectedWacCurrencyMismatch:'Mata uang New Landing Cost berbeda dari WAC saat ini',projectedWacCostNotApplicable:'Field New Landing Cost tidak berlaku untuk kategori SKU ini',projectedWacCostFormulaError:'Formula New Landing Cost gagal dihitung',projectedWacCostError:'New Landing Cost tidak dapat dibaca atau dihitung',projectedWacBatchCount:'{count} batch dalam perjalanan',projectedWacForecastLabel:'Rata-rata bulanan total prediksi pesanan',projectedWacHistoryLabel:'Distribusi penjualan harian 90 hari',projectedWacDemandLabel:'Prediksi penjualan sebelum kedatangan',projectedWacRemainingLabel:'Sisa stok sebelum kedatangan',projectedWacIncomingLabel:'Jumlah barang masuk',projectedWacAfterLabel:'WAC setelah kedatangan',projectedWacCurrentStockLabel:'Stok saat ini',projectedWacCurrentCostLabel:'WAC saat ini',projectedWacIncomingCostLabel:'New Landing Cost',projectedWacFinalLabel:'Estimasi WAC setelah semua batch tiba',projectedWacFinalStockLabel:'Estimasi stok setelah semua batch tiba',projectedWacUnmetLabel:'Permintaan tidak terpenuhi saat stok kosong',projectedWacIncompleteBatch:'Batch dalam perjalanan tidak memiliki ETA atau jumlah yang terkonfirmasi',projectedWacUnestimatedLabel:'Batch tidak dihitung (ETA atau jumlah belum diisi)',daysSinceInbound:'Terakhir masuk {days} hari lalu',daysSinceInboundUnknown:'Tanggal masuk terakhir tidak diketahui',daysSinceInboundHeader:'Hari Sejak Masuk Terakhir',sortHint:'Klik untuk mengurutkan: menurun / menaik / default',srp:'SRP',noData:'Belum ada data SKU untuk merek ini',noFields:'Belum ada kolom biaya. Tambahkan item harga yang perlu dikelola.',add:'Tambah',edit:'Edit',delete:'Hapus',cancel:'Batal',confirm:'Konfirmasi',close:'Tutup',fieldName:'Nama Kolom',fieldKey:'Kode Kolom',fieldType:'Jenis Kolom',unit:'Satuan Tampilan',displayFormat:'Format Sel',decimalPlaces:'Jumlah Desimal',formatAuto:'Otomatis',formatAmount:'Jumlah',formatNumber:'Angka',formatPercent:'Persentase',amount:'Jumlah',percent:'Persentase',number:'Angka',calc:'Rumus',reference:'Referensi Kolom Skema Lain',referenceType:'Referensi',referenceSourceScheme:'Skema Sumber',referenceSourceField:'Kolom Referensi',referenceHelp:'Sistem mencocokkan kolom sumber berdasarkan SKU yang sama dan membaca nilai terbaru saat skema ini dimuat ulang. Mata uang sumber dipertahankan; tidak ada konversi kurs otomatis.',referencePreview:'Pratinjau Referensi',referenceLoading:'Memuat kolom sumber…',referenceNoFields:'Tidak ada kolom yang dapat dirujuk pada skema sumber.',referenceNoSchemes:'Tidak ada skema saluran penjualan lain untuk negara dan merek ini.',switchChannel:'Ganti Saluran Penjualan',addChannel:'Tambah Skema Saluran Penjualan',syncWacField:'Sinkronkan WAC otomatis',syncWacFieldHelp:'Jika diaktifkan, sistem mencocokkan WAC terkonfirmasi terbaru berdasarkan SKU, negara, dan merek. Kolom ini diperbarui otomatis.',syncQuotationField:'Sinkronkan Penawaran Terbaru Otomatis',syncQuotationFieldHelp:'Jika diaktifkan, penawaran terbaru di Manajemen Penawaran dicocokkan berdasarkan merek dan SKU. Mata uang asli dipertahankan dan ditampilkan dengan simbolnya; tanpa konversi kurs.',quoteSource:'Sinkronisasi penawaran otomatis',quoteCurrency:'Mata uang penawaran',wacSource:'Sinkronisasi WAC otomatis',formulaText:'Rumus',categoryFormulaRules:'Aturan Rumus per Kategori',addCategoryRule:'Tambah Aturan Kategori',previewCategoryFormula:'Validasi & Pratinjau',categoryFormulaEmpty:'Tidak ada kategori produk. Atur kategori di master SKU terlebih dahulu.',categoryFormulaPreviewEmpty:'Masukkan rumus, lalu validasi dan pratinjau.',categoryFormulaPreviewOk:'Rumus valid',allCategories:'Semua kategori',categoryScope:'Kategori yang Berlaku',allCategoriesHelp:'Kosongkan untuk menerapkan ke semua kategori.',selectAllCategories:'Pilih semua',percentSettings:'Pengaturan Persentase',defaultPercent:'Persentase Default',batchApplyPercent:'Terapkan ke SKU yang cocok',percentBatchHint:'Terapkan persentase ini ke SKU dalam cakupan saat ini. Setiap SKU tetap dapat diedit secara terpisah di daftar harga.',percentRequired:'Masukkan persentase non-negatif yang valid.',percentApplied:'Persentase berhasil diterapkan ke SKU terkait',noPercentSkus:'Tidak ada SKU yang cocok dengan cakupan ini.',formulaHelp:'Mendukung +, -, *, /, tanda kurung, %, MIN(), MAX(), dan ROUND(). Awalan = opsional. Contoh: ROUND(srp*0.97,0) membulatkan hasil ke bilangan bulat; ROUND(srp,2) mempertahankan dua angka desimal. Nilai kolom persentase 8 berarti 8%; mesin rumus otomatis mengubahnya menjadi 0,08 saat dirujuk. Tidak perlu membaginya dengan 100 secara manual.',formulaFields:'Kolom yang Tersedia',formulaRulesTitle:'Aturan Rumus',addFormulaRule:'Tambah Rumus',copyFormulaRule:'Salin',formulaRuleLabel:'Rumus',formulaText:'Rumus',formulaApplyCategories:'Kategori Berlaku',formulaApplyCategoriesHint:'Pilih kategori produk untuk rumus ini. Anda dapat memilih beberapa kategori.',searchCategories:'Cari kategori',clearCategories:'Hapus Pilihan',selectedCount:'Dipilih',selectedCategories:'Kategori Terpilih',formulaAppliedToCategories:'Rumus ini berlaku untuk',chooseFormulaCategories:'Pilih kategori untuk rumus ini.',formulaEnterHint:'Masukkan rumus, lalu validasi dan pratinjau.',formulaValidating:'Memvalidasi dan melihat pratinjau…',formulaValidPreview:'Validasi berhasil',formulaValidationFailed:'Validasi rumus gagal',formulaRequired:'Masukkan rumus terlebih dahulu.',formulaRuleIncomplete:'Setiap aturan rumus harus memiliki rumus dan minimal satu kategori.',formulaCategoryDuplicate:'Satu kategori dipilih pada beberapa aturan rumus. Periksa kembali pilihan kategori.',formulaCategoryAssigned:'Kategori ini sudah ditetapkan ke aturan rumus lain.',noFormulaRules:'Belum ada aturan rumus. Klik “Tambah Rumus”.',noProductCategories:'Tidak ada kategori produk.',formulaBaseFields:'Data Dasar',formulaFeeFields:'Kolom Biaya Lain',formulaPriceFields:'Kolom Harga',formulaNoFeeFields:'Belum ada kolom biaya lain',formulaOperators:'Operator',formulaFunctions:'Fungsi',formulaPreviewHint:'Rumus divalidasi otomatis. Pratinjau menggunakan SKU pertama pada skema harga ini.',formulaPreviewValid:'Rumus valid',formulaPreviewResult:'Hasil pratinjau',formulaPreviewSample:'SKU pratinjau',formulaPreviewEmpty:'Masukkan rumus untuk validasi dan pratinjau.',formulaPreviewNoSku:'Tidak ada data SKU; pratinjau menggunakan nilai nol.',formulaPreviewError:'Kesalahan rumus',formulaBuilderHint:'Klik kolom, fungsi, atau operator untuk menyisipkannya. Referensi kolom ditampilkan sebagai chip utuh; klik × untuk menghapusnya. Chip merah tidak tersedia di skema ini dan harus dihapus atau diganti. Angka dan operator tetap dapat diedit.',formulaMissingField:'Kolom ini tidak tersedia dalam skema harga saat ini. Hapus chip merah atau ganti dengan kolom dari skema ini.',systemLandingCost:'Landing Cost Sistem',srpManualHint:'SRP dapat diedit langsung di daftar. Nilai manual menggantikan hasil rumus; kosongkan untuk kembali ke hasil rumus.',srpReferenceManualHint:'Nilai manual menggantikan nilai referensi; kosongkan untuk kembali ke nilai dari kolom sumber.',skuMasterPurchasePriceRmb:'Harga Beli Master SKU RMB',skuMasterPurchasePriceUsd:'Harga Beli Master SKU USD',standardPurchasePrice:'Harga Beli Standar',latestConfirmedWac:'WAC Terkonfirmasi Terbaru',wacMissingStatus:'WAC belum tersedia',quoteMissingStatus:'Penawaran tidak tersedia',quoteMissingFieldStatus:'Penawaran {field} tidak tersedia',referenceMissingStatus:'Referensi tidak tersedia',customsRate:'Tarif Bea Cukai Referensi',inventoryQty:'Jumlah Persediaan',liveExchangeRate:'Kurs Real-Time',currentExchangeRate:'Kurs Saat Ini',formulaFxNote:'Saat rumus menggunakan kurs real-time, kurs disinkronkan dari Ringkasan Inventaris dan ditampilkan di bawah judul kolom terkait.',multipleFxRates:'Multi-mata uang',formulaEmpty:'Kosongkan jika SRP belum dihitung.',version:'Versi',restore:'Pulihkan versi ini',importHint:'Gunakan template untuk SRP dan kolom biaya manual. Kolom dengan sinkronisasi WAC aktif diperbarui otomatis dari WAC terkonfirmasi; stok juga disinkronkan otomatis.',importDone:'Impor Excel selesai',exportDone:'Excel diekspor',unsaved:'Ada perubahan yang belum disimpan. Tetap ganti skema?',discardChanges:'Ada perubahan yang belum disimpan. Melanjutkan akan membuang perubahan tersebut. Lanjutkan?',schemeCreated:'Skema harga dibuat',fieldSaved:'Kolom biaya disimpan',reloadFieldData:'Muat ulang data',formulaSaved:'Rumus SRP disimpan',restored:'Versi sebelumnya dipulihkan',noHistory:'Belum ada riwayat versi',stop:'Nonaktifkan Skema',stopConfirm:'Nonaktifkan skema harga ini? Skema tidak akan muncul lagi di daftar.',actions:'Tindakan',deleteScheme:'Hapus Skema',deleteSchemeTitle:'Hapus Skema Harga',deleteSchemeConfirm:'Yakin ingin menghapus skema harga ini secara permanen?',deleteSchemeWarning:'Harga SKU, kolom biaya, tautan biaya WAC, dan riwayat versi untuk skema ini akan dihapus. Riwayat WAC asli tidak akan terpengaruh. Tindakan ini tidak dapat dibatalkan.',schemeDeleted:'Skema harga dihapus',selectCountry:'Pilih negara',selectBrand:'Pilih merek',enterPlatform:'Masukkan nama saluran penjualan',fieldKeyHint:'Gunakan huruf kecil, angka, dan garis bawah, contoh platform_fee',saveFailed:'Gagal menyimpan',skuRequired:'Kolom SKU tidak ditemukan di Excel',missingCategories:' SKU belum memiliki kategori pada data master. Lengkapi kategori sebelum menerapkan biaya per kategori.',landingCost:'Landing Cost',selectWac:'Pilih WAC',wacHistory:'Riwayat WAC',noWacHistory:'Tidak ada riwayat WAC terkonfirmasi untuk SKU ini',latest:'Terbaru',choose:'Gunakan WAC ini',current:'Digunakan',clearLandingCost:'Hapus Landing Cost',warehouse:'Gudang',ciNo:'No. CI',confirmedAt:'Waktu Konfirmasi',inboundDate:'Tanggal Masuk',manualSrp:'Impor Manual',formulaSrp:'Rumus',syncWac:'Sinkronkan WAC Massal',syncWacTitle:'Sinkronisasi Landing Cost Massal',syncWacDesc:'Cocokkan riwayat WAC berdasarkan SKU, negara, dan merek pada skema ini. Gunakan WAC valid terbaru untuk setiap SKU. SKU tanpa kecocokan mempertahankan nilai lama.',matched:'Cocok',unmatched:'Tidak cocok',willUpdate:'Akan diperbarui',unchanged:'Tidak berubah',unmatchedSamples:'SKU tidak cocok',noWacMatch:'WAC valid tidak ditemukan. Landing Cost yang ada tidak akan diubah.',syncWacDone:'Sinkronisasi WAC massal selesai',downloadTemplate:'Unduh Template Impor',templateInstructions:'Petunjuk',templateSku:'Kode SKU dibuat oleh sistem. Jangan diubah.',templateSrp:'Isi SRP dan kolom biaya yang berlaku untuk kategori SKU. Sel kosong tidak akan mengubah data.',templateLanding:'Landing Cost tidak diimpor dari Excel. Kolom dengan sinkronisasi WAC aktif diperbarui otomatis oleh sistem.',templateStock:'Kategori hanya referensi. Stok disinkronkan otomatis.'},sourceLabel:"来源",defaultCurrencyHelp:"根据所选国家自动带入默认币种，也可以手动调整",optionalStore:"店铺名称（选填）",enabled:"开启",disabled:"关闭",sourceLabel:"Source",defaultCurrencyHelp:"The default currency is filled based on the selected country. You can also change it manually.",optionalStore:"Store name (optional)",enabled:"Enabled",disabled:"Disabled",sourceLabel:"Sumber",defaultCurrencyHelp:"Mata uang default akan diisi berdasarkan negara yang dipilih. Anda juga dapat mengubahnya secara manual.",optionalStore:"Nama toko (opsional)",enabled:"Aktif",disabled:"Nonaktif"
};
const state={countries:[],skus:[],brands:[],schemes:[],schemeId:'',scheme:null,fields:[],rows:[],formulaFx:{},forecastStatsDays:90,dirty:{},dirtyCount:0,saveSaving:false,orderSaving:false,freezeSaving:false,draggingFieldId:'',schemeCreateMode:'blank',schemeCopySourceId:'',fieldCopySourceId:'',fieldCopyFields:[],fieldCopySelection:[],fieldCopyLoading:false,fieldCopyBusy:false,fieldCopyError:'',referenceDataCache:{},salesPeriodMetrics:null,salesPeriodAvailable:false,_psUseCachedView:false};
function psSetDirtyState(next){state.dirty=next&&typeof next==='object'?next:{};state.dirtyCount=Object.keys(state.dirty).reduce((total,sku)=>total+Object.keys(state.dirty[sku]||{}).length,0);return state.dirtyCount;}

const PS_SYSTEM_COLUMNS=[
 {key:'__category',label:'category'},
 {key:'__sku',label:'sku'},
 {key:'__sales_period',label:'salesPeriod'},
 {key:'__sales_contribution',label:'salesContribution'},
 {key:'__forecast_avg_sales',label:'forecastAvg'},
 {key:'__stock_qty',label:'stock'},
 {key:'__available_turnover',label:'availableTurnover'},
 {key:'__projected_wac',label:'projectedWac'}
];

 const PS_HIDDEN_FIELDS_STORAGE_PREFIX='ps_hidden_fields_v1_';
function psHiddenFieldsStorageKey(schemeId){
 return PS_HIDDEN_FIELDS_STORAGE_PREFIX+encodeURIComponent(String(schemeId||''));
}
function psSaveHiddenFieldIds(schemeId,ids){
 if(!schemeId)return;
 const values=Array.from(new Set((Array.isArray(ids)?ids:Array.from(ids||[])).map(String).filter(Boolean)));
 try{
  const key=psHiddenFieldsStorageKey(schemeId);
  if(values.length)localStorage.setItem(key,JSON.stringify(values));
  else localStorage.removeItem(key);
 }catch(e){}
}
function psGetHiddenFieldIds(schemeId,fields){
 const source=Array.isArray(fields)?fields:[];
 if(!schemeId)return new Set();
 let saved=[];
 try{
  const parsed=JSON.parse(localStorage.getItem(psHiddenFieldsStorageKey(schemeId))||'[]');
  if(Array.isArray(parsed))saved=parsed.map(String);
 }catch(e){}
 // During an uncached scheme load the field list is temporarily empty.
 // Keep saved IDs until the actual field definitions arrive, rather than clearing preferences.
 if(!source.length)return new Set(saved.filter(Boolean));
 const valid=new Set(source.map(field=>String(field&&field.id||'')).filter(Boolean).concat(PS_SYSTEM_COLUMNS.map(column=>column.key)));
 const cleaned=Array.from(new Set(saved.filter(id=>valid.has(id))));
 if(cleaned.length!==saved.length||cleaned.some((id,index)=>id!==saved[index]))psSaveHiddenFieldIds(schemeId,cleaned);
 return new Set(cleaned);
}
function psGetVisibleFields(fields){
 const source=Array.isArray(fields)?fields:state.fields;
 const hidden=psGetHiddenFieldIds(state.schemeId,source);
 return source.filter(field=>!hidden.has(String(field&&field.id||'')));
}
function psSystemColumnLabel(column){
 return column&&column.key==='__forecast_avg_sales'?forecastAverageLabel():tr(column&&column.label||'');
}
function psGetVisibleSystemColumns(){
 const hidden=psGetHiddenFieldIds(state.schemeId,state.fields);
 return PS_SYSTEM_COLUMNS.filter(column=>!hidden.has(column.key));
}
function psSystemColumnHeaderHtml(column){
 switch(String(column&&column.key||'')){
  case '__category':return '<th>'+tr('category')+'</th>';
  case '__sku':return '<th>'+tr('sku')+'</th>';
  case '__sales_period':return psSalesPeriodHeaderHtml();
  case '__sales_contribution':return '<th class="ps-sales-contribution-th">'+tr('salesContribution')+'</th>';
  case '__forecast_avg_sales':return '<th>'+esc(forecastAverageLabel())+'</th>';
  case '__stock_qty':return '<th>'+tr('stock')+'</th>';
  case '__available_turnover':return '<th>'+tr('availableTurnover')+'</th>';
  case '__projected_wac':return '<th>'+tr('projectedWac')+'</th>';
  default:return '';
 }
}
function psSystemColumnCellHtml(column,context){
 const r=context.row||{};
 switch(String(column&&column.key||'')){
  case '__category':return '<td class="ps-category">'+(r.category?esc(psCategoryDisplayName(r.category)):'&mdash;')+'</td>';
  case '__sku':return '<td class="ps-sku">'+esc(r.sku_code)+'</td>';
  case '__sales_period':return '<td class="ps-value ps-sales-period" data-ps-sales-period="1"'+psSortValueAttr(context.salesSortValue)+'>'+psSalesPeriodCellInner(context.salesMetric,state.salesPeriodAvailable,context.salesRange,context.salesLang)+'</td>';
  case '__sales_contribution':return '<td class="ps-value ps-sales-contribution" data-ps-sales-contribution="1"'+psSortValueAttr(context.contributionSortValue)+'>'+psSalesContributionCellInner(context.salesMetric,state.salesPeriodAvailable)+'</td>';
  case '__forecast_avg_sales':return '<td class="ps-value"'+psSortValueAttr(context.forecastAvg)+'>'+context.forecastAvgText+'</td>';
  case '__stock_qty':return '<td class="ps-stock '+(Number(r.stock_qty)===0?'zero':'')+'"'+psSortValueAttr(Number(r.stock_qty||0))+'>'+Number(r.stock_qty||0).toLocaleString('en-US')+'<div class="ps-stock-meta">'+esc(context.inboundMeta)+'</div></td>';
  case '__available_turnover':return '<td class="ps-value"'+psSortValueAttr(context.availableTurnover)+'>'+context.availableTurnoverText+'</td>';
  case '__projected_wac':return context.projectedWacCell;
  default:return '';
 }
}
function psUpdateFieldVisibilityUI(){
 const hidden=psGetHiddenFieldIds(state.schemeId,state.fields);
 const total=state.fields.length+PS_SYSTEM_COLUMNS.length;
 const count=document.getElementById('ps-fields-count');
 if(count)count.textContent=tr('fieldVisibilityCount').replace('{visible}',String(total-hidden.size)).replace('{total}',String(total));
 const showAll=document.getElementById('ps-fields-show-all');
 if(showAll)showAll.disabled=hidden.size===0||state.orderSaving;
 document.querySelectorAll('#modal-content.modal-price-fields .ps-field-row').forEach(row=>{
  const id=String(row.getAttribute('data-field-id')||'');
  const visible=!hidden.has(id);
  row.classList.toggle('is-hidden',!visible);
  const toggle=row.querySelector('.ps-field-visibility-input');
  if(toggle){
   toggle.checked=visible;
   toggle.title=tr(visible?'hideField':'showField');
   toggle.setAttribute('aria-label',tr(visible?'hideField':'showField'));
  }
 });
}
// ==================== 价格方案瞬时切换缓存 ====================
 // 保留最近使用的真实 DOM 视图，并对表格单元格数量设置总预算；方案数据快照独立缓存。
 // 切换时优先恢复原 DOM（含排序、横向/纵向滚动与冻结列）；未访问方案使用后台预取数据。
 const PS_SCHEME_DATA_TTL=45000;
 const PS_MAX_SCHEME_DATA=12;
 const PS_MAX_SCHEME_VIEWS=6;
 // A cell-count proxy bounds retained table complexity without measuring layout or serializing HTML.
 // Keep the most recent view even when that one table exceeds the budget.
 const PS_MAX_SCHEME_VIEW_CELLS=60000;
 const PS_MAX_SCHEME_PREFETCH=8;
 const PS_MAX_SALES_PERIOD_CACHE=24;
 const PS_SALES_PERIOD_TTL=45000;
 window._psSchemeCache=window._psSchemeCache||{data:new Map(),pending:new Map(),views:new Map(),viewOrder:[],sequence:0,generation:0,prefetchGeneration:0,scope:''};
 window._psSalesPeriodCache=window._psSalesPeriodCache||new Map();
 window._psSalesPeriodPending=window._psSalesPeriodPending||new Map();
 const psSchemeFieldCatalogPending=new Map();
 function psCurrentCacheScope(){
  const user=(typeof currentUser!=='undefined'&&currentUser)||window.currentUser||{};
  const permissions=Array.isArray(user.permissions)?user.permissions.slice().sort().join(','):'';
  let dataScope='';try{dataScope=JSON.stringify(user.data_scope||user.dataScope||{});}catch(e){}
  return [user.id||user.user_id||user.username||'',user.role||'',permissions,dataScope].join('|');
 }
 function psRemoveSchemeView(id){
  const cache=window._psSchemeCache,key=String(id||''),view=cache.views.get(key);
  if(view&&view.node&&!view.node.isConnected)view.node.remove();
  cache.views.delete(key);
  const index=cache.viewOrder.indexOf(key);if(index>=0)cache.viewOrder.splice(index,1);
 }
 function psInvalidateAllSchemeCaches(){
  const cache=window._psSchemeCache;
  cache.generation++;cache.prefetchGeneration++;
  cache.data.clear();cache.pending.clear();psSchemeFieldCatalogPending.clear();
  if(window._psCalculationDetailCache)window._psCalculationDetailCache.clear();
  if(window._psSalesPeriodCache)window._psSalesPeriodCache.clear();
  if(window._psSalesPeriodPending)window._psSalesPeriodPending.clear();
  cache.views.forEach(view=>{if(view&&view.node&&!view.node.isConnected)view.node.remove();});
  cache.views.clear();cache.viewOrder=[];
 }
 function psEnsureCacheScope(){
  const cache=window._psSchemeCache,scope=psCurrentCacheScope();
  if(cache.scope!==scope){psInvalidateAllSchemeCaches();cache.scope=scope;}
 }
 function psTouchSchemeData(id){
  const cache=window._psSchemeCache,key=String(id||''),entry=cache.data.get(key);
  if(!entry)return null;
  cache.data.delete(key);cache.data.set(key,entry);return entry;
 }
 function psGetSchemeData(id){
  psEnsureCacheScope();
  return psTouchSchemeData(id);
 }
 function psSetSchemeData(id,data,generation){
  const cache=window._psSchemeCache,key=String(id||'');
  if(!key||generation!==cache.generation)return null;
  const entry={data,fetchedAt:Date.now(),version:++cache.sequence,scope:cache.scope};
  cache.data.delete(key);cache.data.set(key,entry);
  while(cache.data.size>PS_MAX_SCHEME_DATA){
   const oldest=cache.data.keys().next().value;
   cache.data.delete(oldest);psRemoveSchemeView(oldest);
  }
  return entry;
 }
 function psUpdateCachedSchemeFieldCatalog(id,fields,scheme){
  const key=String(id||''),cache=window._psSchemeCache;
  const entry=cache&&cache.data&&cache.data.get(key);
  if(!key||!Array.isArray(fields)||!entry||!entry.data)return;
  const nextData=Object.assign({},entry.data,{fields});
  if(scheme&&String(scheme.id||'')===key)nextData.scheme=scheme;
  entry.data=nextData;
  // Invalidate any cached table view without resetting the full-data freshness timer.
  entry.version=++cache.sequence;
 }
 // Share simultaneous field-only reads, but retain the original fresh-read policy.
 function psFetchSchemeFieldCatalog(id,retry){
  psEnsureCacheScope();
  const cache=window._psSchemeCache,key=String(id||'');
  if(!key)return Promise.reject(new Error('Missing price scheme ID'));
  const existing=psSchemeFieldCatalogPending.get(key);
  if(existing)return existing;
  const scope=cache.scope,generation=cache.generation;
  let promise;
  promise=api('/api/price-system/schemes/'+encodeURIComponent(key)+'/fields')
   .then(data=>{
    psEnsureCacheScope();
    if(cache.scope!==scope)throw new Error(tr('saveFailed'));
    if(cache.generation!==generation){
     if(retry===false)throw new Error(tr('saveFailed'));
     return psFetchSchemeFieldCatalog(key,false);
    }
    if(!data||data.error||!Array.isArray(data.fields))throw new Error(data&&data.error||tr('saveFailed'));
    return data;
   })
   .finally(()=>{if(psSchemeFieldCatalogPending.get(key)===promise)psSchemeFieldCatalogPending.delete(key);});
  psSchemeFieldCatalogPending.set(key,promise);
  while(psSchemeFieldCatalogPending.size>PS_MAX_SCHEME_DATA)psSchemeFieldCatalogPending.delete(psSchemeFieldCatalogPending.keys().next().value);
  return promise;
 }
 function psFetchSchemeData(id,force){
  psEnsureCacheScope();
  const cache=window._psSchemeCache,key=String(id||'');
  if(!key)return Promise.reject(new Error('Missing price scheme ID'));
  const cached=psGetSchemeData(key);
  if(!force&&cached&&Date.now()-cached.fetchedAt<PS_SCHEME_DATA_TTL)return Promise.resolve(cached.data);
  if(cache.pending.has(key))return cache.pending.get(key);
  const generation=cache.generation;
  let promise;
  promise=api('/api/price-system/schemes/'+encodeURIComponent(key)+'/data')
   .then(data=>{
    if(!data||data.error)throw new Error(data&&data.error||tr('saveFailed'));
    if(generation!==cache.generation)return psFetchSchemeData(key,true);
    psSetSchemeData(key,data,generation);
    return data;
   })
   .finally(()=>{if(cache.pending.get(key)===promise)cache.pending.delete(key);});
  cache.pending.set(key,promise);
  return promise;
 }
 function psSchemeViewLanguage(){return typeof getLang==='function'?getLang():'zh';}
 function psGetSchemeView(id){
  psEnsureCacheScope();
  const cache=window._psSchemeCache,key=String(id||''),view=cache.views.get(key),data=cache.data.get(key);
  if(!view||!data||view.version!==data.version||view.scope!==cache.scope||view.language!==psSchemeViewLanguage()){
   if(view)psRemoveSchemeView(key);
   return null;
  }
  return view;
 }
 function psTouchSchemeView(id){
  const cache=window._psSchemeCache,key=String(id||''),index=cache.viewOrder.indexOf(key);
  if(index>=0)cache.viewOrder.splice(index,1);
  if(cache.views.has(key))cache.viewOrder.push(key);
 }
 function psCaptureSchemeView(id){
  const cache=window._psSchemeCache,key=String(id||''),view=cache.views.get(key);
  if(!view||!view.node)return;
  const scroller=view.node.querySelector('.ps-table-wrap');
  if(scroller){view.scrollTop=scroller.scrollTop;view.scrollLeft=scroller.scrollLeft;}
 }
 function psSchemeViewCellWeight(node){
  const table=node&&node.querySelector('.ps-table-wrap table');
  const rows=table&&table.rows;
  return rows&&rows.length?Math.max(1,rows.length*(rows[0].cells.length||1)):1;
 }
 function psPruneSchemeViews(protectedKey){
  const cache=window._psSchemeCache;
  let total=0;
  cache.views.forEach(view=>{total+=view.cellWeight||1;});
  while(cache.viewOrder.length>PS_MAX_SCHEME_VIEWS||total>PS_MAX_SCHEME_VIEW_CELLS){
   const oldest=cache.viewOrder.find(key=>key!==protectedKey&&!(cache.views.get(key)?.node?.isConnected));
   if(oldest===undefined)break;
   const view=cache.views.get(oldest),entry=cache.data.get(oldest);
   if(entry&&view&&entry.version===view.version)entry.viewScroll={top:view.scrollTop||0,left:view.scrollLeft||0};
   total-=view?.cellWeight||1;
   psRemoveSchemeView(oldest);
  }
 }
 function psStoreSchemeView(id,node){
  if(!id||!node)return;
  const cache=window._psSchemeCache,key=String(id);
  const previous=cache.views.get(key);
  const savedScroll=cache.data.get(key)?.viewScroll;
  let scrollTop=previous?Number(previous.scrollTop||0):Number(savedScroll?.top||0),scrollLeft=previous?Number(previous.scrollLeft||0):Number(savedScroll?.left||0);
  if(previous&&previous.node){
   const oldScroller=previous.node.querySelector('.ps-table-wrap');
   if(oldScroller){scrollTop=oldScroller.scrollTop;scrollLeft=oldScroller.scrollLeft;}
   if(previous.node!==node&&!previous.node.isConnected)previous.node.remove();
  }
  let data=cache.data.get(key);
  if(!data)data=psSetSchemeData(key,{scheme:state.scheme,fields:state.fields,rows:state.rows,forecast_stats_days:state.forecastStatsDays},cache.generation);
  const scroller=node.querySelector('.ps-table-wrap');
  if(scroller){scroller.scrollTop=scrollTop;scroller.scrollLeft=scrollLeft;}
  cache.views.set(key,{node,version:data?data.version:0,scope:cache.scope,language:psSchemeViewLanguage(),scrollTop,scrollLeft,cellWeight:psSchemeViewCellWeight(node)});
  const index=cache.viewOrder.indexOf(key);if(index>=0)cache.viewOrder.splice(index,1);
  cache.viewOrder.push(key);
  psPruneSchemeViews(key);
 }
 function psApplySchemeData(data){
  state.scheme=data.scheme;state.fields=data.fields||[];state.rows=data.rows||[];state.formulaFx=data.formula_fx||{};
  state.forecastStatsDays=Number(data.forecast_stats_days)||90;
 }
 function psScheduleSchemePrefetch(currentId){
  psEnsureCacheScope();
  const current=state.schemes.find(item=>String(item.id)===String(currentId));
  if(!current)return;
  const related=state.schemes.filter(item=>String(item.id)!==String(currentId)&&String(item.country||'')===String(current.country||'')&&String(item.brand||'')===String(current.brand||''));
  // Only prefetch schemes the user can meaningfully switch between without changing country or brand.
  // Loading unrelated schemes adds expensive SKU, inventory and forecast queries with no UX benefit.
  const ids=related.slice(0,PS_MAX_SCHEME_PREFETCH).map(item=>String(item.id));
  const cache=window._psSchemeCache,generation=++cache.prefetchGeneration;
  const run=async()=>{
   for(const id of ids){
    if(generation!==cache.prefetchGeneration)return;
    const cached=psGetSchemeData(id);
    if(cached&&Date.now()-cached.fetchedAt<PS_SCHEME_DATA_TTL)continue;
    try{await psFetchSchemeData(id,false);}catch(e){}
   }
   psTouchSchemeData(currentId);
  };
  if(typeof window.requestIdleCallback==='function')window.requestIdleCallback(()=>run(),{timeout:900});
  else setTimeout(()=>run(),120);
 }
 function psPriceSystemMutationAffectsCache(url){
  const path=String(url||'').split('?')[0];
  if(path.indexOf('/api/price-system/schemes')===0){
   if(path.indexOf('/formula/preview')>=0||path.indexOf('/formula/recalculate-preview')>=0)return false;
   return true;
  }
  return ['/api/inventory','/api/inventory-imports','/api/replenishment-suggestions','/api/sales','/api/quotations','/api/quotation-management','/api/wac','/api/wac-history','/api/skus','/api/sku-master','/api/exchange-rates']
   .some(prefix=>path===prefix||path.indexOf(prefix+'/')===0);
 }
 function psInstallApiMutationInvalidation(){
  if(window.__psSchemeApiWrapped||typeof window.api!=='function')return;
  const originalApi=window.api;
  const wrappedApi=async function(url,method,body,options){
   const result=await originalApi.call(this,url,method,body,options);
   const verb=String(method||'GET').toUpperCase();
   const inventoryRateRead=verb==='GET'&&String(url||'').split('?')[0]==='/api/inventory/currency-rates';
   if((verb!=='GET'||inventoryRateRead)&&psPriceSystemMutationAffectsCache(url))psInvalidateAllSchemeCaches();
   return result;
  };
  wrappedApi.__psSchemeApiWrapped=true;
  window.api=wrappedApi;
  window.__psSchemeApiWrapped=true;
 }
 psInstallApiMutationInvalidation();

function tr(k){const l=typeof getLang==='function'?getLang():'zh';return (TXT[l]&&TXT[l][k])||TXT.zh[k]||k;}
function esc(v){return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
// Reuse the same en-US number formatters across all rendered table cells.
// Only the existing 0–6 decimal precision choices are used; no rounding rules change.
const psNumberFormatters=new Map();
function psFormatNumber(value,min,max){
 min=Math.trunc(min);max=Math.trunc(max);
 const key=min+'|'+max;
 let formatter=psNumberFormatters.get(key);
 if(!formatter){formatter=new Intl.NumberFormat('en-US',{minimumFractionDigits:min,maximumFractionDigits:max});psNumberFormatters.set(key,formatter);}
 return formatter.format(value);
}
function fmt(v){const n=Number(v);return v==null||v===''||!Number.isFinite(n)?'—':psFormatNumber(n,2,2);}
function forecastAverageLabel(){return tr('forecastAvg').replace('{days}',String(state.forecastStatsDays||90));}
const PS_SALES_PERIOD_STORAGE_KEY='ps_sales_period_range';
function psSalesPeriodDefaultRange(){
 const today=new Date();
 const end=new Date(today.getFullYear(),today.getMonth(),today.getDate());
 const start=new Date(end.getFullYear(),end.getMonth(),end.getDate()-29);
 function fmtDate(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
 return {from:fmtDate(start),to:fmtDate(end)};
}
function psSalesPeriodRangeValid(range){
 return !!(range&&window.RPSalesPeriod&&window.RPSalesPeriod.parseYmd(range.from)&&window.RPSalesPeriod.parseYmd(range.to)&&String(range.from)<=String(range.to));
}
function psGetSalesPeriodRange(){
 const shared=window._psSalesPeriodRange;
 if(psSalesPeriodRangeValid(shared))return {from:String(shared.from),to:String(shared.to)};
 let saved=null;
 try{saved=JSON.parse(localStorage.getItem(PS_SALES_PERIOD_STORAGE_KEY)||'null');}catch(e){}
 const valid=psSalesPeriodRangeValid(saved);
 window._psSalesPeriodRange=valid?{from:String(saved.from),to:String(saved.to)}:psSalesPeriodDefaultRange();
 return {from:window._psSalesPeriodRange.from,to:window._psSalesPeriodRange.to};
}
function psSalesPeriodRangeLabel(range){
 range=range||psGetSalesPeriodRange();
 const from=String(range.from||''),to=String(range.to||'');
 const quickApi=window.__ciDateRangeFilterV2;
 if(quickApi&&typeof quickApi.buildQuickRanges==='function'){
  const quickRanges=quickApi.buildQuickRanges(new Date());
  for(let i=0;i<quickRanges.length;i++){
   if(quickRanges[i].from===from&&quickRanges[i].to===to)return quickRanges[i].label;
  }
 }
 function shortDate(value){const parts=value.split('-');return parts.length===3?parts[1]+'/'+parts[2]:value;}
 if(from.slice(0,4)!==to.slice(0,4))return from.slice(2)+'-'+to.slice(2);
 return shortDate(from)+'-'+shortDate(to);
}
function psSalesPeriodHeaderHtml(){
 const range=psGetSalesPeriodRange();
 const full=range.from+' 至 '+range.to;
 return '<th class="ps-sales-period-th"><button type="button" class="ci-date-filter-trigger ps-sales-period-trigger" aria-haspopup="dialog" aria-expanded="false" aria-label="'+esc(tr('salesPeriodDialog'))+'" title="'+esc(full)+'">' +
  '<span class="ps-sales-period-title">'+esc(tr('salesPeriod'))+'</span>' +
  '<span class="ps-sales-period-range" data-ps-sales-period-range>'+esc(psSalesPeriodRangeLabel(range))+'</span>' +
  '<span class="ps-sales-period-chevron" aria-hidden="true">⌄</span>' +
 '</button></th>';
}
function psSalesPeriodChangeHtml(current,previous){
 const currentQty=Number(current)||0,previousQty=Number(previous)||0;
 if(previousQty<=0)return currentQty>0
  ?'<div class="ps-sales-period-change up">↑ '+esc(tr('salesPeriodNew'))+'</div>'
  :'<div class="ps-sales-period-change flat">—</div>';
 const pct=Math.round(((currentQty-previousQty)/previousQty)*1000)/10;
 if(pct>0)return '<div class="ps-sales-period-change up">↑ '+pct.toFixed(1)+'%</div>';
 if(pct<0)return '<div class="ps-sales-period-change down">↓ '+Math.abs(pct).toFixed(1)+'%</div>';
 return '<div class="ps-sales-period-change flat">→ 0.0%</div>';
}
function psSalesPeriodCellInner(metric,available,range,lang){
 if(!available)return '<span class="ps-muted">—</span>';
 metric=metric||{current:0,previous:0};
 return '<div class="ps-sales-period-current">'+(Number(metric.current)||0).toLocaleString('en-US')+'</div>'+
  '<div style="display:flex;align-items:baseline;justify-content:center;white-space:nowrap">'+
  psSalesPeriodChangeHtml(metric.current||0,metric.previous||0)+
  (window.RPSalesPeriod&&window.RPSalesPeriod.dailyAverageHtml?window.RPSalesPeriod.dailyAverageHtml(metric.current||0,range||psGetSalesPeriodRange(),lang||(typeof getLang==='function'?getLang():'zh')):'')+'</div>';
}
function psSalesContributionCellInner(metric,available){
 if(!available||!metric||metric.contribution==null)return '<span class="ps-sales-contribution flat">—</span>';
 const down=metric.direction==='down';
 return '<span class="ps-sales-contribution '+(down?'down':'up')+'">'+(down?'↓':'↑')+' '+Number(metric.contribution).toFixed(1)+'%</span>';
}
function psSalesPeriodMetricForRow(row){
 const metrics=state.salesPeriodMetrics;
 if(!metrics||!metrics.byKey||!state.scheme||!row)return null;
 return metrics.byKey[String(row.sku_code||'')+'|'+String(state.scheme.country||'')]||null;
}
function psUpdateSalesPeriodCells(root,metrics,available){
 if(!root)return;
 const activeMetrics=metrics||state.salesPeriodMetrics;
 const isAvailable=available==null?!!state.salesPeriodAvailable:!!available;
 const table=root.querySelector('.ps-table-wrap table');
 const columnKeys=table&&psTableColumnCache.get(table)?.keys;
 const salesColumnIndex=columnKeys?columnKeys.indexOf('__sales_period'):-1;
 const contributionColumnIndex=columnKeys?columnKeys.indexOf('__sales_contribution'):-1;
 // If both metrics are hidden, there is nothing to paint. Restoring either column refreshes it.
 if(columnKeys&&salesColumnIndex<0&&contributionColumnIndex<0)return;
 const range=isAvailable?psGetSalesPeriodRange():null;
 const lang=typeof getLang==='function'?getLang():'zh';
 const country=String(state.scheme&&state.scheme.country||'');
 function patch(cell,html,sortValue){
  if(cell.innerHTML!==html)cell.innerHTML=html;
  if(cell.getAttribute('data-sort-value')!==sortValue)cell.setAttribute('data-sort-value',sortValue);
 }
 root.querySelectorAll('tbody tr[data-sku]').forEach(tr=>{
  const sku=String(tr.getAttribute('data-sku')||'');
  const metric=isAvailable&&activeMetrics&&activeMetrics.byKey?activeMetrics.byKey[sku+'|'+country]||null:null;
  const salesCell=columnKeys?(salesColumnIndex>=0?tr.cells[salesColumnIndex]:null):tr.querySelector('[data-ps-sales-period]');
  const contributionCell=columnKeys?(contributionColumnIndex>=0?tr.cells[contributionColumnIndex]:null):tr.querySelector('[data-ps-sales-contribution]');
  if(salesCell)patch(salesCell,psSalesPeriodCellInner(metric,isAvailable,range,lang),isAvailable?String(Number(metric&&metric.current)||0):'');
  if(contributionCell)patch(contributionCell,psSalesContributionCellInner(metric,isAvailable),isAvailable&&metric&&metric.sortValue!=null?String(metric.sortValue):'');
 });
 const sort=table&&_psTableSort.get(table);
 if(sort&&sort.dir!=='none'&&salesColumnIndex>=0&&sort.col===salesColumnIndex)psApplyTableSort(table,sort.col,sort.dir);
}
function psDestroySalesPeriodPicker(){
 if(window._psSalesPeriodPicker&&typeof window._psSalesPeriodPicker.destroy==='function')window._psSalesPeriodPicker.destroy();
 window._psSalesPeriodPicker=null;
}
// Release transient controls before route replacement; warm scheme caches remain available.
window.psReleasePageResources=function(){
 psDestroySalesPeriodPicker();
 psHideProjectedWacPopover();
 psReleaseCalculationPopoverResources();
 cancelPendingPriceSystemFormulaPreviews();
 // Invalidate field-editor requests and release retained contenteditable nodes/ranges.
 if(window.__psFormulaPreviewTimer)clearTimeout(window.__psFormulaPreviewTimer);
 window.__psFormulaPreviewTimer=null;
 window.__psFormulaPreviewSeq=(Number(window.__psFormulaPreviewSeq)||0)+1;
 window.__psFieldEditorOpenRequest=(Number(window.__psFieldEditorOpenRequest)||0)+1;
 window.__psFormulaTargetInput=null;
 window.__psFormulaTargetRange=null;
 psSchemeLoadSequence++;
 window._psSchemeCache.prefetchGeneration++;
};
function psMountSalesPeriodPicker(root){
 if(!root||typeof window.mountCIDateRangePicker!=='function')return;
 const trigger=root.querySelector('.ps-sales-period-trigger');
 if(!trigger)return;
 const range=psGetSalesPeriodRange();
 window._psSalesPeriodPicker=window.mountCIDateRangePicker(trigger,{
  initialRange:range,
  defaultRange:psSalesPeriodDefaultRange,
  dialogLabel:tr('salesPeriodDialog'),
  startLabel:tr('salesPeriodStart'),
  endLabel:tr('salesPeriodEnd'),
  emptyPlaceholder:tr('salesPeriodEmpty'),
  startPlaceholder:tr('salesPeriodStartPlaceholder'),
  endPlaceholder:tr('salesPeriodEndPlaceholder'),
  clearLabel:tr('salesPeriodClear'),
  doneLabel:tr('salesPeriodDone'),
  renderTrigger:function(button,nextRange){
   const label=button.querySelector('[data-ps-sales-period-range]');
   if(label)label.textContent=psSalesPeriodRangeLabel(nextRange);
   button.title=String(nextRange.from||'')+' 至 '+String(nextRange.to||'');
  },
  onChange:psApplySalesPeriodRange
 });
}
function psSalesPeriodCacheKey(schemeId,range){
 return String(schemeId||'')+'|'+String(range&&range.from||'')+'|'+String(range&&range.to||'');
}
function psApplySalesPeriodMetrics(schemeId,range,data,root){
 if(String(state.schemeId||'')!==String(schemeId||''))return;
 const currentRange=psGetSalesPeriodRange();
 if(currentRange.from!==range.from||currentRange.to!==range.to)return;
 const rows=state.rows.map(row=>({sku_code:row.sku_code,country:state.scheme&&state.scheme.country||''}));
 state.salesPeriodMetrics=window.RPSalesPeriod.buildMetrics(rows,data||{});
 state.salesPeriodAvailable=true;
 const target=root&&root.isConnected?root:document.querySelector('#ps-main .ps-scheme-view[data-scheme-id="'+String(schemeId).replace(/"/g,'')+'"]');
 psUpdateSalesPeriodCells(target,state.salesPeriodMetrics,true);
}
function psGetCachedSalesPeriod(key){
 const cache=window._psSalesPeriodCache,entry=cache.get(key);
 if(!entry)return null;
 if(Date.now()-entry.fetchedAt>=PS_SALES_PERIOD_TTL){cache.delete(key);return null;}
 cache.delete(key);cache.set(key,entry);
 return entry;
}
function psStoreSalesPeriod(key,data){
 const cache=window._psSalesPeriodCache;
 cache.delete(key);cache.set(key,{data,fetchedAt:Date.now()});
 while(cache.size>PS_MAX_SALES_PERIOD_CACHE)cache.delete(cache.keys().next().value);
}
async function psRefreshSalesPeriodMetrics(schemeId,range,root){
 const id=String(schemeId||'');
 const selected=range||psGetSalesPeriodRange();
 if(!id||!psSalesPeriodRangeValid(selected)||!window.RPSalesPeriod)return;
 psEnsureCacheScope();
 const generation=window._psSchemeCache.generation;
 const key=psSalesPeriodCacheKey(id,selected);
 const cached=psGetCachedSalesPeriod(key);
 if(cached){
  psApplySalesPeriodMetrics(id,selected,cached.data,root);
  return;
 }
 let pending=window._psSalesPeriodPending&&window._psSalesPeriodPending.get(key);
 if(!pending){
  const url='/api/price-system/schemes/'+encodeURIComponent(id)+'/sales-period?start='+encodeURIComponent(selected.from)+'&end='+encodeURIComponent(selected.to);
  pending=api(url).then(response=>{
   if(!response||response.success===false)throw new Error(response&&response.error||tr('saveFailed'));
   const data=response.data&&typeof response.data==='object'?response.data:{};
   if(window._psSchemeCache.generation===generation&&window._psSalesPeriodPending.get(key)===pending)psStoreSalesPeriod(key,data);
   return data;
  }).finally(()=>{if(window._psSalesPeriodPending.get(key)===pending)window._psSalesPeriodPending.delete(key);});
  window._psSalesPeriodPending.set(key,pending);
 }
 try{
  const data=await pending;
  if(window._psSchemeCache.generation!==generation)return;
  psApplySalesPeriodMetrics(id,selected,data,root);
 }catch(error){
  if(window._psSchemeCache.generation!==generation)return;
  if(String(state.schemeId||'')===id){
   const current=psGetSalesPeriodRange();
   if(current.from===selected.from&&current.to===selected.to){
    state.salesPeriodMetrics=null;state.salesPeriodAvailable=false;
    const target=root&&root.isConnected?root:document.querySelector('#ps-main .ps-scheme-view[data-scheme-id="'+id.replace(/"/g,'')+'"]');
    psUpdateSalesPeriodCells(target,null,false);
   }
  }
  if(typeof console!=='undefined'&&console.warn)console.warn('[price-system] sales period data unavailable',error);
 }
}
async function psApplySalesPeriodRange(range){
 if(!psSalesPeriodRangeValid(range))return;
 let from=String(range.from),to=String(range.to);
 if(from>to){const swap=from;from=to;to=swap;}
 const current=psGetSalesPeriodRange();
 if(current.from===from&&current.to===to)return;
 window._psSalesPeriodRange={from,to};
 try{localStorage.setItem(PS_SALES_PERIOD_STORAGE_KEY,JSON.stringify(window._psSalesPeriodRange));}catch(e){}
 state.salesPeriodMetrics=null;state.salesPeriodAvailable=false;
 const root=document.querySelector('#ps-main .ps-scheme-view[data-scheme-id="'+String(state.schemeId||'').replace(/"/g,'')+'"]');
 psUpdateSalesPeriodCells(root,null,false);
 const label=root&&root.querySelector('[data-ps-sales-period-range]');
 if(label)label.textContent=psSalesPeriodRangeLabel({from,to});
 await psRefreshSalesPeriodMetrics(state.schemeId,{from,to},root);
}
function psFreezeColumnOptions(){
 const hidden=psGetHiddenFieldIds(state.schemeId,state.fields);
 const base=PS_SYSTEM_COLUMNS.map(column=>({key:column.key,label:psSystemColumnLabel(column),hidden:hidden.has(column.key)}));
 const seen=new Set(base.map(item=>item.key));
 state.fields.forEach(field=>{
  const key=String(field&&field.field_key||'').trim();
  if(key&&!seen.has(key)){
   seen.add(key);
   base.push({key,label:String(field.field_name||key),hidden:hidden.has(String(field.id||''))});
  }
 });
 return [{key:'none',label:tr('freezeNone'),hidden:false}].concat(base);
}
function psCurrentFreezeFieldKey(){
 const raw=state.scheme&&state.scheme.freeze_field_key;
 const key=raw==null||String(raw)===''?'__sku':String(raw);
 return psFreezeColumnOptions().some(option=>option.key===key)?key:'__sku';
}
const psFrozenCellsByTable=new WeakMap();
function psApplyFrozenColumns(root){
 const table=root&&root.querySelector?root.querySelector('.ps-table-wrap table'):null;
 if(!table||!table.tHead||!table.tHead.rows.length)return;
 const allOptions=psFreezeColumnOptions().filter(option=>option.key!=='none');
 const options=allOptions.filter(option=>!option.hidden);
 const visibleIndexByKey=new Map(options.map((option,index)=>[option.key,index]));
 const selected=psCurrentFreezeFieldKey();
 let targetIndex=selected==='none'?-1:(visibleIndexByKey.has(selected)?visibleIndexByKey.get(selected):-1);
 // If the saved freeze boundary is hidden, freeze through the nearest visible column to its left.
 // Keep the saved boundary unchanged so unhiding that field restores the original freeze point.
 if(targetIndex<0&&selected!=='none'){
  const savedIndex=allOptions.findIndex(option=>option.key===selected);
  for(let index=savedIndex-1;index>=0;index--){
   const fallbackIndex=visibleIndexByKey.get(allOptions[index].key);
   if(fallbackIndex!=null){targetIndex=fallbackIndex;break;}
  }
 }
 const freezeCount=targetIndex<0?0:targetIndex+1;
 const previousCells=psFrozenCellsByTable.get(table)||new Set();
 const nextCells=new Set();
 const headerCells=table.tHead.rows[0].cells;
 // Measure header widths before touching table cells, avoiding layout read/write interleaving.
 const offsets=new Array(freezeCount);
 let left=0;
 for(let column=0;column<freezeCount;column++){
  offsets[column]=left;
  const header=headerCells[column];
  if(header)left+=header.getBoundingClientRect().width||header.offsetWidth||0;
 }
 // Track actual cells, not their old column indexes: hiding/restoring a column moves nodes.
 // Only write changed sticky styles; clear obsolete styles even on detached cells.
 const rows=table.rows;
 const leftValues=offsets.map(offset=>offset+'px');
 for(let rowIndex=0;freezeCount&&rowIndex<rows.length;rowIndex++){
  const cells=rows[rowIndex].cells;
  for(let column=0;column<freezeCount;column++){
   const cell=cells[column];
   if(!cell)continue;
   nextCells.add(cell);
   if(!cell.classList.contains('ps-frozen-cell'))cell.classList.add('ps-frozen-cell');
   if(cell.style.left!==leftValues[column])cell.style.left=leftValues[column];
   const last=column===freezeCount-1;
   if(cell.classList.contains('ps-frozen-last')!==last)cell.classList.toggle('ps-frozen-last',last);
  }
 }
 previousCells.forEach(cell=>{
  if(nextCells.has(cell))return;
  cell.classList.remove('ps-frozen-cell','ps-frozen-last');
  if(cell.style.left)cell.style.left='';
 });
 psFrozenCellsByTable.set(table,nextCells);
}
let psProjectedWacActiveCell = null;

function psWacNumber(value, maxFractionDigits) {
 if (value == null || value === '') return '—';
 const n = Number(value);
 return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: maxFractionDigits == null ? 1 : maxFractionDigits }) : '—';
}
function psWacAmount(value, currency) {
 if (value == null || value === '') return '—';
 const n = Number(value);
 if (!Number.isFinite(n)) return '—';
 return (currency ? currency + ' ' : '') + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function psWacMetricRow(label, value, extraClass) {
 return '<div class="ps-wac-metric ' + (extraClass || '') + '"><span>' + esc(label) + '</span><strong>' + esc(value == null ? '—' : value) + '</strong></div>';
}
function psWacSectionHeader(symbol, label, kind) {
 return '<div class="ps-wac-section-head"><span class="ps-wac-section-icon ' + esc(kind || '') + '">' + esc(symbol) + '</span><strong>' + esc(label) + '</strong></div>';
}
function projectedWacPopoverHtml(row) {
 const meta = row && row.projected_wac_meta || {};
 const currency = String(meta.currency || (state.scheme && state.scheme.currency) || '').trim();
 const amount = value => psWacAmount(value, currency);
 const reasonKeys = {
  no_eta_batch: 'projectedWacNoBatch',
  missing_forecast: 'projectedWacMissingForecast',
  missing_incoming_cost: 'projectedWacMissingCost',
  missing_incoming_cost_field: 'projectedWacMissingCost',
  missing_current_wac: 'projectedWacMissingCurrentWac',
  currency_mismatch: 'projectedWacCurrencyMismatch',
  cost_field_not_applicable: 'projectedWacCostNotApplicable',
  incoming_cost_formula_error: 'projectedWacCostFormulaError',
  incoming_cost_unavailable: 'projectedWacCostError',
  incomplete_inbound_batch_data: 'projectedWacIncompleteBatch'
 };
 const currentRows = [
  psWacMetricRow(tr('projectedWacCurrentStockLabel'), psWacNumber(meta.current_stock_qty, 1)),
  psWacMetricRow(tr('projectedWacCurrentCostLabel'), amount(meta.current_wac), 'is-emphasis'),
  psWacMetricRow(tr('projectedWacIncomingCostLabel'), amount(meta.incoming_unit_cost)),
  psWacMetricRow(tr('projectedWacForecastLabel'), psWacNumber(meta.monthly_forecast, 2)),
  psWacMetricRow(tr('projectedWacHistoryLabel'), String(meta.history_start_date || '—') + ' ~ ' + String(meta.history_end_date || '—'))
 ].join('');

 const calculatedBatches = Array.isArray(meta.batches) ? meta.batches : [];
 const sourceBatches = calculatedBatches.length ? calculatedBatches : (Array.isArray(meta.inbound_batches) ? meta.inbound_batches : []);
 const groups = new Map();
 sourceBatches.forEach(batch => {
  const arrivalDate = String(batch.effective_eta_date || batch.eta_date || '—');
  if (!groups.has(arrivalDate)) groups.set(arrivalDate, {
   demand: batch.forecast_demand_before_arrival,
   remaining: batch.remaining_stock_before_arrival,
   batches: []
  });
  groups.get(arrivalDate).batches.push(batch);
 });
 const arrivalHtml = Array.from(groups.entries()).map(entry => {
  const arrivalDate = entry[0];
  const group = entry[1];
  const batchHtml = group.batches.map(batch => {
   const batchLabel = batch.batch_no || batch.ci_no || batch.batch_id || 'Inbound';
   return '<div class="ps-wac-batch-card">' +
    '<div class="ps-wac-batch-head"><span>' + esc(tr('projectedWacBatchLabel')) + '</span><span class="ps-wac-batch-tag">' + esc(batchLabel) + '</span></div>' +
    '<div class="ps-wac-batch-metrics">' +
     psWacMetricRow(tr('projectedWacIncomingLabel'), psWacNumber(batch.quantity, 1)) +
     psWacMetricRow(tr('projectedWacAfterLabel'), amount(batch.projected_wac_after_arrival), 'is-emphasis') +
    '</div>' +
   '</div>';
  }).join('');
  return '<div class="ps-wac-arrival-group">' +
   '<div class="ps-wac-arrival-date"><span>' + esc(tr('projectedWacArrivalDateLabel')) + '</span><strong>' + esc(arrivalDate) + '</strong></div>' +
   '<div class="ps-wac-arrival-summary">' +
    '<div><span>' + esc(tr('projectedWacDemandLabel')) + '</span><strong>' + esc(psWacNumber(group.demand, 1)) + '</strong></div>' +
    '<div><span>' + esc(tr('projectedWacRemainingLabel')) + '</span><strong>' + esc(psWacNumber(group.remaining, 1)) + '</strong></div>' +
   '</div>' + batchHtml +
  '</div>';
 }).join('');
 const arrivalContent = arrivalHtml || '<div class="ps-wac-empty">' + esc(tr('projectedWacNoBatchDetails')) + '</div>';

 const reasonText = meta.reason ? tr(reasonKeys[meta.reason] || 'projectedWacMissingCost') : '';
 const warningHtml = reasonText
  ? '<div class="ps-wac-warning"><strong>' + esc(tr('projectedWacUnavailable')) + '</strong><span>' + esc(reasonText) + '</span></div>'
  : '';

 const unestimated = Array.isArray(meta.unestimated_batches) ? meta.unestimated_batches : [];
 const unestimatedHtml = unestimated.length
  ? '<div class="ps-wac-warning-list"><strong>' + esc(tr('projectedWacUnestimatedLabel')) + ' (' + unestimated.length + ')</strong>' +
    unestimated.map(batch => {
     const label = batch.batch_no || batch.ci_no || batch.batch_id || 'Inbound';
     const date = batch.eta_date || '—';
     const qty = batch.quantity_unknown ? '—' : psWacNumber(batch.quantity, 1);
     return '<div><span>' + esc(label) + '</span><span>' + esc(date) + ' · ' + esc(qty) + '</span></div>';
    }).join('') +
   '</div>'
  : '';

 const hasResult = row && row.projected_wac != null && !meta.reason;
 const resultValue = hasResult ? amount(row.projected_wac) : '—';
 const resultHtml = '<div class="ps-wac-result-highlight' + (hasResult ? '' : ' is-unavailable') + '">' +
  '<span>' + esc(tr('projectedWacFinalLabel')) + '</span><strong>' + esc(resultValue) + '</strong>' +
 '</div>' +
 psWacMetricRow(tr('projectedWacFinalStockLabel'), hasResult ? psWacNumber(meta.remaining_stock_qty, 1) : '—', 'ps-wac-final-stock');

 const unmetHtml = Number(meta.unmet_demand_total || 0) > 0
  ? '<div class="ps-wac-unmet">' + esc(tr('projectedWacUnmetLabel')) + ': <strong>' + esc(psWacNumber(meta.unmet_demand_total, 1)) + '</strong></div>'
  : '';
 const costSourceHtml = meta.cost_field_name
  ? '<div class="ps-wac-cost-source">' + esc(tr('projectedWacCostSourceLabel')) + ': ' + esc(meta.cost_field_name) + '</div>'
  : '';

 return '<div class="ps-wac-popover-head">' +
   '<span class="ps-wac-title-mark' + (meta.reason ? ' is-warning' : '') + '">●</span>' +
   '<div class="ps-wac-title-copy"><strong>' + esc(tr('projectedWacCardTitle')) + '</strong><span>' + esc(String(row && row.sku_code || '')) + '</span></div>' +
  '</div>' +
  warningHtml +
  '<section class="ps-wac-section">' +
   psWacSectionHeader('▥', tr('projectedWacSectionCurrent'), 'is-green') +
   '<div class="ps-wac-metrics">' + currentRows + '</div>' +
  '</section>' +
  '<section class="ps-wac-section">' +
   psWacSectionHeader('↘', tr('projectedWacSectionArrival'), 'is-blue') +
   arrivalContent + unestimatedHtml +
  '</section>' +
  '<section class="ps-wac-section ps-wac-result-section">' +
   psWacSectionHeader('◎', tr('projectedWacSectionResult'), 'is-result') +
   resultHtml + unmetHtml +
  '</section>' +
  costSourceHtml;
}
function psEnsureProjectedWacPopover() {
 let popover = document.getElementById('ps-projected-wac-popover');
 if (!popover) {
  popover = document.createElement('div');
  popover.id = 'ps-projected-wac-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-hidden', 'true');
  document.body.appendChild(popover);
 }
 return popover;
}
function psHideProjectedWacPopover() {
 const popover = document.getElementById('ps-projected-wac-popover');
 if (popover) {
  popover.classList.remove('visible', 'is-above');
  popover.setAttribute('aria-hidden', 'true');
 }
 if (psProjectedWacActiveCell) psProjectedWacActiveCell.setAttribute('aria-expanded', 'false');
 psProjectedWacActiveCell = null;
}
function psShowProjectedWacPopover(cell) {
 if (!cell) return;
 if (psProjectedWacActiveCell === cell) {
  const currentPopover = document.getElementById('ps-projected-wac-popover');
  if (currentPopover && currentPopover.classList.contains('visible')) return;
 }
 if (psProjectedWacActiveCell && psProjectedWacActiveCell !== cell) psProjectedWacActiveCell.setAttribute('aria-expanded', 'false');
 const rowElement = cell.closest('tr');
 const sku = rowElement && rowElement.getAttribute('data-sku') || '';
 const row = (Array.isArray(state.rows) ? state.rows : []).find(item => String(item && item.sku_code || '') === String(sku));
 if (!row) return;
 const popover = psEnsureProjectedWacPopover();
 popover.innerHTML = '<div class="ps-wac-popover-scroll">' + projectedWacPopoverHtml(row) + '</div>';
 popover.classList.remove('is-above');
 popover.classList.add('visible');
 popover.setAttribute('aria-hidden', 'false');
 cell.setAttribute('aria-expanded', 'true');
 psProjectedWacActiveCell = cell;

 const rect = cell.getBoundingClientRect();
 const popRect = popover.getBoundingClientRect();
 const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
 const viewportHeight = document.documentElement.clientHeight || window.innerHeight;
 let left = rect.left + rect.width / 2 - popRect.width / 2;
 left = Math.max(12, Math.min(left, viewportWidth - popRect.width - 12));
 let top = rect.bottom + 11;
 let above = false;
 if (top + popRect.height > viewportHeight - 12) {
  top = rect.top - popRect.height - 11;
  above = true;
 }
 if (top < 12) {
  top = 12;
  above = false;
 }
 if (top + popRect.height > viewportHeight - 12) top = Math.max(12, viewportHeight - popRect.height - 12);
 popover.classList.toggle('is-above', above);
 const arrowX = Math.max(20, Math.min(rect.left + rect.width / 2 - left, popRect.width - 20));
 popover.style.setProperty('--ps-wac-arrow-x', arrowX + 'px');
 popover.style.left = Math.round(left) + 'px';
 popover.style.top = Math.round(top) + 'px';
}
function psBindProjectedWacPopover() {
 if (window.__psProjectedWacPopoverBound) return;
 window.__psProjectedWacPopoverBound = true;
 psEnsureProjectedWacPopover();
 document.addEventListener('click', function(event) {
  const cell = event.target && event.target.closest ? event.target.closest('.ps-projected-wac') : null;
  const popover = document.getElementById('ps-projected-wac-popover');
  if (cell) {
   event.preventDefault();
   if (psProjectedWacActiveCell === cell && popover && popover.classList.contains('visible')) psHideProjectedWacPopover();
   else psShowProjectedWacPopover(cell);
   return;
  }
  if (popover && popover.contains(event.target)) return;
  psHideProjectedWacPopover();
 });
 document.addEventListener('scroll', function(event) {
  const popover = document.getElementById('ps-projected-wac-popover');
  if (popover && popover.contains(event.target)) return;
  if (psProjectedWacActiveCell) psHideProjectedWacPopover();
 }, true);
 window.addEventListener('resize', function() {
  if (psProjectedWacActiveCell) psHideProjectedWacPopover();
 });
}

let psCalculationPopoverActiveCell = null;
function psCalcText(key) {
 const lang = typeof getLang === 'function' ? String(getLang() || 'zh').toLowerCase() : 'zh';
 const dict = {
  zh:{title:'计算详情',formula:'计算公式',inputs:'代入数值',process:'计算过程',result:'计算结果',automatic:'自动计算',reference:'引用字段',sync:'自动同步',manual:'手动录入',source:'数据来源',sourceScheme:'来源方案',sourceField:'来源字段',sku:'匹配 SKU',error:'计算异常',date:'记录日期',ci:'关联 CI',warehouse:'仓库',version:'WAC 版本',loading:'正在读取计算明细…',loadError:'计算明细读取失败'},
  en:{title:'Calculation details',formula:'Formula',inputs:'Input values',process:'Calculation',result:'Result',automatic:'Auto calculated',reference:'Referenced field',sync:'Auto synced',manual:'Manual entry',source:'Data source',sourceScheme:'Source scheme',sourceField:'Source field',sku:'Matched SKU',error:'Calculation error',date:'Record date',ci:'Related CI',warehouse:'Warehouse',version:'WAC version',loading:'Loading calculation details…',loadError:'Unable to load calculation details'},
  id:{title:'Detail perhitungan',formula:'Rumus',inputs:'Nilai input',process:'Proses perhitungan',result:'Hasil',automatic:'Dihitung otomatis',reference:'Kolom referensi',sync:'Sinkron otomatis',manual:'Input manual',source:'Sumber data',sourceScheme:'Skema sumber',sourceField:'Kolom sumber',sku:'SKU yang cocok',error:'Kesalahan perhitungan',date:'Tanggal catatan',ci:'CI terkait',warehouse:'Gudang',version:'Versi WAC',loading:'Memuat detail perhitungan…',loadError:'Gagal memuat detail perhitungan'},
  th:{title:'รายละเอียดการคำนวณ',formula:'สูตรคำนวณ',inputs:'ค่าที่ใช้คำนวณ',process:'ขั้นตอนการคำนวณ',result:'ผลลัพธ์',automatic:'คำนวณอัตโนมัติ',reference:'ฟิลด์อ้างอิง',sync:'ซิงค์อัตโนมัติ',manual:'กรอกด้วยตนเอง',source:'แหล่งข้อมูล',sourceScheme:'แผนต้นทาง',sourceField:'ฟิลด์ต้นทาง',sku:'SKU ที่จับคู่',error:'ข้อผิดพลาดในการคำนวณ',date:'วันที่บันทึก',ci:'CI ที่เกี่ยวข้อง',warehouse:'คลังสินค้า',version:'เวอร์ชัน WAC',loading:'กำลังโหลดรายละเอียดการคำนวณ…',loadError:'ไม่สามารถโหลดรายละเอียดการคำนวณได้'}
 };
 return (dict[lang] || dict.zh)[key] || dict.zh[key] || key;
}
function psCalcNumber(value, places) {
 const n = Number(value);
 return Number.isFinite(n) ? n.toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:places == null ? 4 : places}) : '—';
}
function psCalcNestedFormulaHtml(detail, depth) {
 if (!detail || depth > 3) return '';
 const kind = detail.kind || 'source';
 let html = '<div class="ps-calc-nested-tree">';
 if (kind === 'formula') {
  const inputs = Array.isArray(detail.inputs) ? detail.inputs : [];
  html += '<div class="ps-calc-nested-formula">'+esc(detail.readable_formula || detail.formula || '—')+'</div>';
  if (inputs.length) {
   html += '<div class="ps-calc-nested-inputs">'+inputs.map(input => {
    const value = input.value == null ? '—' : psCalcNumber(input.value, 4) + (input.is_percent ? '%' : (input.unit ? ' '+esc(input.unit) : ''));
    return '<div class="ps-calc-nested-row"><span>'+esc(input.name || input.key || '')+'</span><strong>'+value+'</strong></div>'+psCalcNestedFormulaHtml(input.nested, depth + 1);
   }).join('')+'</div>';
  }
  if (detail.substituted_formula) html += '<div class="ps-calc-nested-process">'+esc(detail.substituted_formula)+'</div>';
 } else {
  if (detail.field_name) html += '<div class="ps-calc-nested-formula">'+esc(detail.field_name)+'</div>';
  const rows = [];
  if (detail.source) rows.push([psCalcText('source'), detail.source]);
  if (detail.source_scheme) rows.push([psCalcText('sourceScheme'), detail.source_scheme]);
  if (detail.source_field) rows.push([psCalcText('sourceField'), detail.source_field]);
  if (detail.source_date) rows.push([psCalcText('date'), String(detail.source_date).slice(0,10)]);
  if (detail.source_ci) rows.push([psCalcText('ci'), detail.source_ci]);
  if (detail.source_warehouse) rows.push([psCalcText('warehouse'), detail.source_warehouse]);
  if (detail.source_version != null) rows.push([psCalcText('version'), String(detail.source_version)]);
  if (detail.rate != null) rows.push([psCalcText('rate'), psCalcNumber(detail.rate, 6)]);
  if (rows.length) html += '<div class="ps-calc-nested-inputs">'+rows.map(item => '<div class="ps-calc-nested-row"><span>'+esc(item[0])+'</span><strong>'+esc(item[1])+'</strong></div>').join('')+'</div>';
 }
 if (detail.error) html += '<div class="ps-calc-error">'+esc(detail.error)+'</div>';
 return html+'</div>';
}
function psCalculationPopoverHtml(detail, field, row, kind) {
 const d = detail || {};
 const actualKind = d.kind || kind || 'manual';
 const badge = actualKind === 'formula' ? psCalcText('automatic') : actualKind === 'reference' ? psCalcText('reference') : (actualKind === 'sync_wac' || actualKind === 'sync_quotation') ? psCalcText('sync') : psCalcText('manual');
 const title = d.field_name || field && field.field_name || field && field.field_key || psCalcText('title');
 const currencyCode = d.currency || field && field.unit || state.scheme && state.scheme.currency || '';
 const resultValue = d.result != null ? d.result : row && row.values && field ? row.values[field.field_key] : null;
 const isPercentResult = !!(field && (field.field_type === 'percent' || field.display_format === 'percent' || String(field.unit || '').trim() === '%'));
 const resultText = resultValue == null ? '—' : (isPercentResult ? psCalcNumber(resultValue, field && field.decimal_places)+'%' : (currencyCode ? esc(currencyCode)+' ' : '') + psCalcNumber(resultValue, field && field.decimal_places));
 let body = '';
 if (actualKind === 'formula') {
  const inputs = Array.isArray(d.inputs) ? d.inputs : [];
  body += '<div class="ps-calc-section"><div class="ps-calc-label">'+psCalcText('formula')+'</div><div class="ps-calc-formula">'+esc(d.readable_formula || d.formula || '—')+'</div></div>';
  if (inputs.length) {
   body += '<div class="ps-calc-section"><div class="ps-calc-label">'+psCalcText('inputs')+'</div><div class="ps-calc-inputs">';
   body += inputs.map(input => {
    const value = input.value == null ? '—' : psCalcNumber(input.value, 4) + (input.is_percent ? '%' : (input.unit ? ' '+esc(input.unit) : ''));
    const nested = psCalcNestedFormulaHtml(input.nested, 1);
    return '<div class="ps-calc-input-row"><span>'+esc(input.name || input.key || '')+'</span><strong>'+value+'</strong></div>'+nested;
   }).join('');
   body += '</div></div>';
  }
  body += '<div class="ps-calc-section"><div class="ps-calc-label">'+psCalcText('process')+'</div><div class="ps-calc-process">'+esc(d.substituted_formula || d.readable_formula || d.formula || '—')+'</div></div>';
  if (d.exchange_rate && d.exchange_rate.rate) body += '<div class="ps-calc-foot">'+psCalcText('source')+'：'+esc(d.exchange_rate.source || '库存总表')+' · '+esc(psCalcNumber(d.exchange_rate.rate, 6))+'</div>';
 } else if (actualKind === 'reference') {
  body += '<div class="ps-calc-section"><div class="ps-calc-input-row"><span>'+psCalcText('sourceScheme')+'</span><strong>'+esc(d.source_scheme || '—')+'</strong></div><div class="ps-calc-input-row"><span>'+psCalcText('sourceField')+'</span><strong>'+esc(d.source_field || '—')+'</strong></div><div class="ps-calc-input-row"><span>'+psCalcText('sku')+'</span><strong>'+esc(d.source_sku || row && row.sku_code || '—')+'</strong></div></div>';
 } else if (actualKind === 'sync_wac' || actualKind === 'sync_quotation') {
  body += '<div class="ps-calc-section"><div class="ps-calc-input-row"><span>'+psCalcText('source')+'</span><strong>'+esc(d.source || (actualKind === 'sync_wac' ? 'WAC 历史记录' : '报价管理'))+'</strong></div>';
  if (d.source_date) body += '<div class="ps-calc-input-row"><span>'+psCalcText('date')+'</span><strong>'+esc(String(d.source_date).slice(0,10))+'</strong></div>';
  if (d.source_ci) body += '<div class="ps-calc-input-row"><span>'+psCalcText('ci')+'</span><strong>'+esc(d.source_ci)+'</strong></div>';
  if (d.source_warehouse) body += '<div class="ps-calc-input-row"><span>'+psCalcText('warehouse')+'</span><strong>'+esc(d.source_warehouse)+'</strong></div>';
  if (d.source_version != null) body += '<div class="ps-calc-input-row"><span>'+psCalcText('version')+'</span><strong>'+esc(String(d.source_version))+'</strong></div>';
  body += '</div>';
 } else body += '<div class="ps-calc-section"><div class="ps-calc-manual">'+psCalcText('manual')+'</div></div>';
 if (d.error) body += '<div class="ps-calc-error">'+psCalcText('error')+'：'+esc(d.error)+'</div>';
 body += '<div class="ps-calc-result"><span>'+psCalcText('result')+'</span><strong>'+resultText+'</strong></div>';
 return '<div class="ps-calc-popover-head"><div class="ps-calc-icon">ƒx</div><div class="ps-calc-head-copy"><strong>'+esc(title)+' · '+psCalcText('title')+'</strong><span>'+esc(row && row.sku_code || '')+'</span></div><span class="ps-calc-badge">'+badge+'</span></div>'+body;
}
function psEnsureCalculationPopover() {
 let popover = document.getElementById('ps-calculation-popover');
 if (!popover) { popover=document.createElement('div');popover.id='ps-calculation-popover';popover.setAttribute('role','dialog');popover.setAttribute('aria-hidden','true');document.body.appendChild(popover); }
 return popover;
}
function psHideCalculationPopover() {
 const popover=document.getElementById('ps-calculation-popover');
 if(popover){popover.classList.remove('visible','is-above');popover.setAttribute('aria-hidden','true');}
 if(psCalculationPopoverActiveCell)psCalculationPopoverActiveCell.setAttribute('aria-expanded','false');
 psCalculationPopoverActiveCell=null;
}
let psCalculationRowsSnapshot=null,psCalculationRowsBySku=new Map();
let psCalculationFieldsSnapshot=null,psCalculationFieldsByKey=new Map();
let psCalculationObjectSequence=0;
const psCalculationObjectIds=new WeakMap();
function psCalculationObjectId(value){
 if(!value||typeof value!=='object')return '0';
 let id=psCalculationObjectIds.get(value);
 if(!id){id=String(++psCalculationObjectSequence);psCalculationObjectIds.set(value,id);}
 return id;
}
function psGetCalculationRowBySku(sku){
 const rows=Array.isArray(state.rows)?state.rows:[];
 if(psCalculationRowsSnapshot!==rows){
  const next=new Map();
  rows.forEach(row=>{const key=String(row&&row.sku_code||'');if(key&&!next.has(key))next.set(key,row);});
  psCalculationRowsBySku=next;psCalculationRowsSnapshot=rows;
 }
 return psCalculationRowsBySku.get(String(sku||''))||null;
}
function psGetCalculationFieldByKey(key){
 const fields=Array.isArray(state.fields)?state.fields:[];
 if(psCalculationFieldsSnapshot!==fields){
  const next=new Map();
  fields.forEach(field=>{const fieldKey=String(field&&field.field_key||'');if(fieldKey&&!next.has(fieldKey))next.set(fieldKey,field);});
  psCalculationFieldsByKey=next;psCalculationFieldsSnapshot=fields;
 }
 return psCalculationFieldsByKey.get(String(key||''))||null;
}
// Reset transient indexes without discarding the bounded warm scheme cache.
function psReleaseCalculationPopoverResources(){
 psHideCalculationPopover();
 psCalculationRowsSnapshot=null;psCalculationRowsBySku.clear();
 psCalculationFieldsSnapshot=null;psCalculationFieldsByKey.clear();
 const popover=document.getElementById('ps-calculation-popover');
 if(popover)popover.replaceChildren();
}
function psStoreCalculationDetailResult(cache,key,request,result){
 // A cleared/evicted request must never repopulate a cache or overwrite a newer request.
 const pending=cache.get(key);
 if(!pending||pending.promise!==request)return false;
 cache.set(key,result);
 return true;
}
function psShowCalculationPopover(cell) {
 if(!cell)return;
 psEnsureCacheScope();
 const sku=String(cell.getAttribute('data-sku')||''),key=String(cell.getAttribute('data-field-key')||'');
 const row=psGetCalculationRowBySku(sku);
 const field=psGetCalculationFieldByKey(key);
 if(!row||!field)return;
 const detailCache=window._psCalculationDetailCache||(window._psCalculationDetailCache=new Map());
 // Rows and field definitions are replaced as immutable data snapshots; identity keys
 // avoid serializing large formula/value objects on every click while remaining snapshot-safe.
 const cacheKey=[
  String(state.scheme&&state.scheme.id||''),psCalculationObjectId(row),
  psCalculationObjectId(row.values),psCalculationObjectId(row.landing_cost),
  psCalculationObjectId(row.value_currencies),psCalculationObjectId(row.formula_context),
  psCalculationObjectId(row.formula_exchange_rates),psCalculationObjectId(row.formula_errors),
  String(field.formula||''),psCalculationObjectId(field.formula_rules),psCalculationObjectId(field)
 ].join('|');
 const cachedDetail=detailCache.get(cacheKey);
 const detail=cachedDetail&&cachedDetail.detail!==undefined?cachedDetail.detail:(row.calculation_details&&row.calculation_details[key]||null);
 let error=row.formula_errors&&row.formula_errors[key]||'';
 const popover=psEnsureCalculationPopover();
 popover.innerHTML='<div class="ps-calc-popover-scroll">'+(cachedDetail&&cachedDetail.loading?'<div class="ps-calc-loading">'+psCalcText('loading')+'</div>':psCalculationPopoverHtml(detail,field,row,cell.getAttribute('data-calc-kind')) )+'</div>';
 if(!cachedDetail&&!row.calculation_details){
  const request=api('/api/price-system/schemes/'+encodeURIComponent(String(state.scheme&&state.scheme.id||''))+'/calculation-detail?sku='+encodeURIComponent(sku)+'&field='+encodeURIComponent(key))
   .then(data=>{psEnsureCacheScope();if(psStoreCalculationDetailResult(detailCache,cacheKey,request,{detail:data&&data.detail||null,error:data&&data.error||'',value:data&&data.value})&&psCalculationPopoverActiveCell===cell&&cell.isConnected)psShowCalculationPopover(cell);})
   .catch(fetchError=>{psEnsureCacheScope();if(psStoreCalculationDetailResult(detailCache,cacheKey,request,{detail:null,error:fetchError&&fetchError.message||psCalcText('loadError')})&&psCalculationPopoverActiveCell===cell&&cell.isConnected)psShowCalculationPopover(cell);});
  detailCache.set(cacheKey,{loading:true,promise:request});while(detailCache.size>300)detailCache.delete(detailCache.keys().next().value);
 }
 if(cachedDetail&&cachedDetail.error)error=cachedDetail.error;
 if(error){const node=document.createElement('div');node.className='ps-calc-error';node.textContent=error;popover.querySelector('.ps-calc-popover-scroll').appendChild(node);}
 popover.classList.remove('is-above');popover.classList.add('visible');popover.setAttribute('aria-hidden','false');cell.setAttribute('aria-expanded','true');psCalculationPopoverActiveCell=cell;
 const rect=cell.getBoundingClientRect(),popRect=popover.getBoundingClientRect(),vw=document.documentElement.clientWidth||window.innerWidth,vh=document.documentElement.clientHeight||window.innerHeight;
 let left=rect.left+rect.width/2-popRect.width/2;left=Math.max(12,Math.min(left,vw-popRect.width-12));
 let top=rect.bottom+10,above=false;if(top+popRect.height>vh-12){top=rect.top-popRect.height-10;above=true;}if(top<12){top=12;above=false;}if(top+popRect.height>vh-12)top=Math.max(12,vh-popRect.height-12);
 popover.classList.toggle('is-above',above);popover.style.setProperty('--ps-calc-arrow-x',Math.max(20,Math.min(rect.left+rect.width/2-left,popRect.width-20))+'px');popover.style.left=Math.round(left)+'px';popover.style.top=Math.round(top)+'px';
}
function psBindCalculationPopover() {
 if(window.__psCalculationPopoverBound)return;
 window.__psCalculationPopoverBound=true;psEnsureCalculationPopover();
 const findCell=event=>event.target&&event.target.closest?event.target.closest('[data-calc-hover="1"]'):null;
 document.addEventListener('click',function(event){
  const cell=findCell(event);
  if(cell){
   event.preventDefault();event.stopPropagation();
   if(psCalculationPopoverActiveCell===cell&&document.getElementById('ps-calculation-popover')?.classList.contains('visible')){psHideCalculationPopover();return;}
   psShowCalculationPopover(cell);return;
  }
  const popover=document.getElementById('ps-calculation-popover');
  if(popover&&!popover.contains(event.target))psHideCalculationPopover();
 });
 document.addEventListener('scroll',function(){if(psCalculationPopoverActiveCell)psHideCalculationPopover();},true);
 window.addEventListener('resize',function(){if(psCalculationPopoverActiveCell)psHideCalculationPopover();});
}
const psCurrencySymbols=new Map();
function currencySymbol(code){
 const raw=String(code||'').trim().toUpperCase();if(!raw)return '';
 if(psCurrencySymbols.has(raw))return psCurrencySymbols.get(raw);
 const symbol=psComputeCurrencySymbol(raw);
 if(psCurrencySymbols.size>=32)psCurrencySymbols.delete(psCurrencySymbols.keys().next().value);
 psCurrencySymbols.set(raw,symbol);
 return symbol;
}
function psComputeCurrencySymbol(code){const raw=String(code||'').trim().toUpperCase();if(!raw)return '';const dollar=String.fromCharCode(36),overrides={RMB:'¥',SGD:'S'+dollar,AUD:'A'+dollar,HKD:'HK'+dollar,CAD:'CA'+dollar,NZD:'NZ'+dollar,TWD:'NT'+dollar};if(overrides[raw])return overrides[raw];const normalized=raw==='RMB'?'CNY':raw;try{const part=new Intl.NumberFormat('en-US',{style:'currency',currency:normalized,currencyDisplay:'narrowSymbol',minimumFractionDigits:0,maximumFractionDigits:0}).formatToParts(0).find(x=>x.type==='currency');return part&&part.value||raw;}catch(_e){return raw;}}
function formatAmountInput(value,decimalPlaces){const n=Number(value);if(value==null||value===''||!Number.isFinite(n))return '';const p=Number.isFinite(Number(decimalPlaces))?Math.max(0,Math.min(6,Number(decimalPlaces))):2;return psFormatNumber(n,0,p);}
const _psFieldCategoriesCache=new WeakMap();
function psRuleGapLabel(){
 const lang=psSchemeViewLanguage();
 return lang==='en'?'Missing category formula':lang==='id'?'Rumus kategori belum diatur':'类目公式未配置';
}
function psRuleGap(f,r){
 const key=String(r.category||'').trim();
 if(!key||key==='未分类'||f.field_type!=='formula'||f.field_key==='srp'||!applies(f,r))return false;
 const rules=psFieldCopyParseRules(f.formula_rules);
 return !String(rules[key]||'').trim()&&Object.keys(rules).length>0;
}
function psRuleGapNotice(){
 const groups=new Map();
 for(const row of state.rows){
  const key=String(row.category||'').trim();
  if(!groups.has(key))groups.set(key,state.fields.filter(f=>psRuleGap(f,row)).map(f=>f.field_name||f.field_key));
 }
 const lines=[];
 for(const [key,names] of groups)if(names.length)lines.push('<div style="margin-top:6px;white-space:normal"><b>'+esc(psCategoryDisplayName(key))+'</b> · '+names.map(n=>esc(n)).join(' / ')+'</div>');
 return lines.length?'<details id="ps-rule-gaps" class="ps-warning" style="display:block"><summary style="cursor:pointer">'+esc(psRuleGapLabel())+' · '+lines.length+'</summary>'+lines.join('')+'</details>':'';
}
function psRuleGapCell(){
 return '<button type="button" style="background:none;border:0;cursor:pointer;color:#985400" onclick="event.stopPropagation();const d=document.getElementById(\'ps-rule-gaps\');if(d){d.open=true;d.scrollIntoView({block:\'nearest\'});}">'+esc(psRuleGapLabel())+'</button>';
}
function cats(f){
 if(!f||typeof f!=='object')return [];
 const raw=f.applicable_categories;
 if(Array.isArray(raw))return raw;
 const cached=_psFieldCategoriesCache.get(f);
 if(cached&&cached.raw===raw)return cached.value;
 let parsed=[];
 try{const value=JSON.parse(raw||'[]');parsed=Array.isArray(value)?value:[];}catch(e){parsed=[];}
 _psFieldCategoriesCache.set(f,{raw,value:parsed});
 return parsed;
}
function applies(f,r){const a=cats(f);return !a.length||a.includes(String(r.category||'').trim());}
// Build an applicability plan once per render, not once per SKU/field cell.
function psBuildRenderCategoryPlan(fields){
 const unrestricted=new Set(),byCategory=new Map();
 fields.forEach(field=>{
  const categories=cats(field);
  if(!categories.length){unrestricted.add(field);return;}
  categories.forEach(category=>{
   if(typeof category!=='string')return;
   if(!byCategory.has(category))byCategory.set(category,new Set());
   byCategory.get(category).add(field);
  });
 });
 return {unrestricted,byCategory};
}
function currency(){return esc(state.scheme&&state.scheme.currency||'');}
function err(e){if(typeof showToast==='function')showToast(e&&e.message||String(e),'danger');else if(typeof showFlash==='function')showFlash(e&&e.message||String(e),'danger');}
function styles(){
 if(document.getElementById('price-system-styles'))return;
 const s=document.createElement('style');s.id='price-system-styles';
 s.textContent=[
 '#ps-root{color:#1d1d1f;font-size:13px}',
 '#ps-root .ps-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin:4px 2px 14px}',
 '#ps-root .ps-title{font-size:22px;font-weight:650;letter-spacing:-.02em}',
 '#ps-root .ps-subtitle{font-size:12px;color:#86868b;margin-top:3px}',
 '#ps-root .ps-actions{display:flex;align-items:center;gap:7px;flex-wrap:wrap}',
 '#ps-root .ps-btn{border:1px solid #d2d2d7;background:#fff;color:#333;border-radius:7px;padding:7px 11px;font:inherit;cursor:pointer;white-space:nowrap}',
 '#ps-root .ps-btn:hover{background:#f5f5f7}#ps-root .ps-btn.primary{background:#0071e3;border-color:#0071e3;color:#fff}',
 '#ps-root .ps-btn:disabled{opacity:.4;cursor:not-allowed}#ps-root .ps-save-action:disabled:not([aria-busy="true"]){background:#f5f5f7;border-color:#e1e1e5;color:#777;opacity:1}#ps-root .ps-save-action[aria-busy="true"]{cursor:progress}',
 '#ps-root .ps-toolbar{display:flex;align-items:center;gap:clamp(10px,1vw,16px);flex-wrap:nowrap;background:#fff;border:1px solid #e8e8ed;border-radius:10px;padding:9px 12px;margin-bottom:10px;min-height:54px;box-sizing:border-box}#ps-root .ps-toolbar-primary{display:flex;align-items:center;gap:9px;flex:0 0 auto;min-width:0}',
 '#ps-root .ps-toolbar label{font-size:12px;color:#777}#ps-root .ps-select{height:32px;border:1px solid #d2d2d7;border-radius:6px;background:#fff;padding:0 9px;color:#222;min-width:230px;font:inherit}',
 '#ps-root .ps-actions-menu-wrap{position:relative;display:inline-flex}#ps-root .ps-actions-toggle{display:inline-flex;align-items:center;gap:10px}#ps-root .ps-actions-caret{font-size:11px;color:inherit;transition:transform .15s}#ps-root .ps-actions-toggle[aria-expanded="true"] .ps-actions-caret{transform:rotate(180deg)}#ps-root .ps-actions-menu{position:absolute;top:calc(100% + 7px);right:0;z-index:40;min-width:205px;max-height:min(70vh,560px);overflow-y:auto;padding:5px;background:#fff;border:1px solid #e5e7eb;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12)}#ps-root .ps-actions-menu[hidden]{display:none}#ps-root .ps-actions-menu button{display:flex;align-items:center;gap:10px;width:100%;height:36px;padding:0 10px;border:0;border-radius:7px;background:#fff;color:#30343b;text-align:left;font:inherit;cursor:pointer}#ps-root .ps-actions-menu button:hover{background:#f2f6fb}#ps-root .ps-actions-menu button:disabled{opacity:.4;cursor:not-allowed}#ps-root .ps-actions-menu button.danger{color:#d93025}#ps-root .ps-actions-menu button.danger:hover{background:#fff2f0}#ps-root .ps-actions-menu .ps-menu-divider{height:1px;margin:5px 4px;background:#ececf0}#ps-root .ps-actions-menu .ps-menu-icon{width:16px;color:#727b87;text-align:center}#ps-root .ps-actions-menu button.danger .ps-menu-icon{color:#d93025}',
 '#ps-root .ps-meta{display:flex;align-items:center;gap:clamp(8px,1vw,14px);flex:1 1 auto;min-width:0;flex-wrap:nowrap;margin:0;overflow:hidden}#ps-root .ps-pill{background:transparent;color:#555;border-radius:0;padding:0;font-size:12px;white-space:nowrap}',
 '#ps-root .ps-channel-switcher{display:flex;align-items:center;gap:8px;flex:0 0 auto;flex-wrap:nowrap;margin:0 0 0 auto;padding:0;border:0;background:transparent}.ps-channel-switch-label{color:#707987;font-size:12px;white-space:nowrap}.ps-channel-buttons{display:flex;align-items:center;gap:6px;flex-wrap:nowrap}.ps-channel-button{height:30px;padding:0 13px;border:1px solid #dfe3e9;border-radius:999px;background:#fff;color:#4b5563;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}.ps-channel-button:hover{background:#f6f8fb}.ps-channel-button.active{border-color:#8bb7f2;background:#eef5ff;color:#1769c2;font-weight:650}.ps-channel-add{height:30px;margin-left:6px;padding:0 10px;border:0;border-radius:7px;background:transparent;color:#1769c2;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}.ps-channel-add:hover{background:#f2f7ff}@media(max-width:1600px){#ps-root .ps-toolbar{flex-wrap:wrap}#ps-root .ps-meta{order:3;flex:1 1 100%;min-width:100%;padding-top:4px}#ps-root .ps-channel-switcher{margin-left:auto}}@media(max-width:760px){#ps-root .ps-toolbar-primary{flex-wrap:wrap;width:100%}#ps-root .ps-meta{flex-wrap:wrap;overflow:visible;min-width:0}#ps-root .ps-channel-switcher{margin-left:0;flex-wrap:wrap}}',
 '#ps-root .ps-workspace-group-select{height:32px;max-width:155px;border:1px solid #d2d2d7;border-radius:6px;background:#fff;padding:0 7px;color:#444;font:inherit}#ps-root tr[data-ps-group-label] td{border-top:1px solid #d8dce2}#ps-root tr[data-ps-group-label] td.ps-category{font-weight:650;color:#34373d}#ps-root td[data-ps-group-heading]::before{content:attr(data-ps-group-heading);display:block;font-size:10px;font-weight:600;color:#626b78;white-space:normal;margin-bottom:4px;text-align:left}.ps-band-config{display:grid;gap:10px}.ps-band-config p{font-size:12px;color:#626b78;margin:0}.ps-band-config-row{display:grid;grid-template-columns:minmax(100px,1fr) minmax(140px,2fr);gap:12px;align-items:center}.ps-band-config-row input{border:1px solid #d2d2d7;border-radius:6px;padding:7px;font:inherit;width:100%;box-sizing:border-box}', 
 '#ps-root .ps-card{background:#fff;border:1px solid #e8e8ed;border-radius:10px;overflow:hidden}#ps-root .ps-table-wrap{overflow:auto;max-height:calc(100vh - 270px);min-height:180px}',
 '#ps-root table{border-collapse:separate;border-spacing:0;width:max-content;min-width:0;table-layout:auto;font-size:12px}',
 '#ps-root th{position:sticky;top:0;z-index:2;background:#f7f7f9;color:#666;font-weight:600;text-align:center;padding:10px 9px;border-bottom:1px solid #e8e8ed;white-space:nowrap}',
 '#ps-root td{padding:7px 9px;border-bottom:1px solid #f0f0f2;white-space:nowrap;vertical-align:middle;text-align:center}#ps-root tbody tr:hover{background:#fafafa}',
 '#ps-root th:nth-child(1),#ps-root td:nth-child(1){width:120px;min-width:120px;max-width:120px}',
 '#ps-root th:nth-child(2),#ps-root td:nth-child(2){width:170px;min-width:170px;max-width:170px}',
 '#ps-root th.ps-frozen-cell{position:sticky;top:0;background:#f7f7f9;z-index:6}',
 '#ps-root td.ps-frozen-cell{position:sticky;background:#fff;z-index:4}',
 '#ps-root .ps-frozen-last{box-shadow:2px 0 5px rgba(0,0,0,.07)}',
 '#ps-root tbody tr:hover td.ps-frozen-cell{background:#fafafa}',
 '#ps-root .ps-category{color:#666;text-align:center}#ps-root .ps-sku{font-weight:600;color:#252525;text-align:center}#ps-root .ps-name{color:#555;max-width:220px;overflow:hidden;text-overflow:ellipsis}',
 '#ps-root .ps-stock{text-align:center;font-variant-numeric:tabular-nums}#ps-root .ps-stock.zero{color:#ff3b30;font-weight:700}#ps-root .ps-stock-meta{font-size:9px;line-height:1.3;color:#a1a1a6;font-weight:400;margin-top:1px;white-space:nowrap}',
 '#ps-root th.ps-sales-period-th{min-width:125px;padding:6px 8px}#ps-root .ps-sales-period-trigger{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:100%;min-height:34px;padding:0 14px 0 2px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;white-space:normal;text-align:center}#ps-root .ps-sales-period-title{font-weight:600}#ps-root .ps-sales-period-range{font-size:10px;line-height:1.25;font-weight:400;color:#969da7;margin-top:2px}#ps-root .ps-sales-period-chevron{position:absolute;right:1px;top:0;color:#8b929c;font-size:12px}#ps-root .ps-sales-period-trigger:hover .ps-sales-period-title{color:#0071e3}#ps-root th.ps-sales-contribution-th{min-width:135px}#ps-root td.ps-sales-period,#ps-root td.ps-sales-contribution{min-width:110px}#ps-root .ps-sales-period-current{font-variant-numeric:tabular-nums}#ps-root .ps-sales-period-change{font-size:10px;line-height:1.3;margin-top:2px;font-weight:400}#ps-root .ps-sales-period-change.up,#ps-root .ps-sales-contribution.up{color:#16834a!important}#ps-root .ps-sales-period-change.down,#ps-root .ps-sales-contribution.down{color:#e5484d!important}#ps-root .ps-sales-period-change.flat,#ps-root .ps-sales-contribution.flat{color:#a1a1a6!important}#ps-root .ps-sales-contribution{font-variant-numeric:tabular-nums;white-space:nowrap}',
 '#ps-root .ps-landing{min-width:0;display:flex;align-items:center;justify-content:center;gap:8px;text-align:center}#ps-root .ps-landing-value{font-weight:650;color:#222;text-align:center}#ps-root .ps-landing-meta{font-size:9px;line-height:1.3;color:#a1a1a6;margin-top:1px}#ps-root .ps-btn.ps-mini{padding:4px 7px;font-size:11px}',
 '#ps-root .ps-value{text-align:center;font-variant-numeric:tabular-nums}#ps-root td.ps-calc-hover,#ps-root td.ps-projected-wac{cursor:pointer}#ps-root .ps-input{width:112px;height:29px;border:1px solid #dedee3;border-radius:5px;padding:3px 7px;text-align:center;font:inherit;background:#fff}',
 '#ps-root .ps-input:focus{outline:2px solid rgba(0,113,227,.18);border-color:#0071e3}#ps-root .ps-input.dirty{background:#fff8e7;border-color:#e5a000}',
 '#ps-root .ps-unit{color:#999;font-size:10px;margin-left:4px}#ps-root .ps-srp{font-weight:700;color:#1d1d1f;text-align:center}#ps-root .ps-muted{color:#aaa}#ps-root .ps-warning{margin:8px 0 12px;padding:8px 11px;border:1px solid #f3d28a;background:#fff9e8;color:#8a6500;border-radius:7px;font-size:12px}',
 '#ps-root .ps-empty{padding:42px 18px;text-align:center;color:#86868b}#ps-root .ps-empty strong{display:block;color:#444;font-size:15px;margin-bottom:6px}',
 '#ps-root .ps-bottom{display:flex;justify-content:space-between;align-items:center;padding:9px 12px;color:#888;font-size:11px;border-top:1px solid #eee}#ps-root .ps-dirty{color:#a66b00}',
 '#ps-root .ps-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}#ps-root .ps-form-group{display:flex;flex-direction:column;gap:5px;margin-bottom:10px}#ps-root .ps-form-group.full{grid-column:1/-1}',
 '#ps-root .ps-form-group label{font-size:12px;color:#666}#ps-root .ps-form-group input,#ps-root .ps-form-group select,#ps-root .ps-form-group textarea{width:100%;border:1px solid #d2d2d7;border-radius:6px;padding:8px 9px;font:inherit;background:#fff;color:#222}',
 '#ps-root .ps-form-group textarea{min-height:84px;resize:vertical}#ps-root .ps-help{font-size:11px;color:#999;line-height:1.6}',
 '.ps-scheme-create{width:min(100%,760px);margin:0 auto;padding:8px 12px 12px;box-sizing:border-box;color:#252a31;font-size:14px}',
 '.ps-scheme-create .ps-scheme-intro{margin:0 0 20px;color:#7b8491;font-size:13px;line-height:1.6}',
 '.ps-scheme-create .ps-scheme-mode-switch{display:flex;gap:8px;margin:0 0 16px;flex-wrap:wrap}',
 '.ps-scheme-create .ps-scheme-mode-switch .ps-btn{min-width:142px}',
 '.ps-scheme-create .ps-scheme-copy-help{margin:0 0 16px;padding:11px 13px;border:1px solid #e5e9ef;border-radius:8px;background:#f8fafc;color:#697586;font-size:12px;line-height:1.6}',
 '.ps-scheme-create .ps-scheme-section{padding:20px 22px 10px;border:1px solid #e5e9ef;border-radius:12px;background:#fff}',
 '.ps-scheme-create .ps-scheme-section-title{margin:0 0 18px;font-size:15px;font-weight:650;color:#252a31}',
 '.ps-scheme-create .ps-scheme-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:18px;row-gap:2px}',
 '.ps-scheme-create .ps-scheme-field{display:flex;min-width:0;flex-direction:column;gap:7px;margin:0 0 15px}',
 '.ps-scheme-create .ps-scheme-field label{font-size:12px;font-weight:600;color:#596273;line-height:1.4}',
 '.ps-scheme-create .ps-scheme-field input,.ps-scheme-create .ps-scheme-field select{box-sizing:border-box;width:100%;height:40px;min-width:0;padding:0 12px;border:1px solid #d9dfe8;border-radius:8px;background:#fff;color:#252a31;font:inherit;font-size:14px;outline:none;transition:border-color .15s,box-shadow .15s}',
 '.ps-scheme-create .ps-scheme-field input::placeholder{color:#a0a8b4}',
 '.ps-scheme-create .ps-scheme-field input:focus,.ps-scheme-create .ps-scheme-field select:focus{border-color:#3478e5;box-shadow:0 0 0 3px rgba(52,120,229,.12)}',
 '.ps-scheme-create .ps-scheme-field .ps-scheme-help{font-size:11px;color:#929baa;line-height:1.5}',
 '.ps-scheme-create .ps-scheme-field.full{grid-column:1/-1}',
 '@media(max-width:640px){.ps-scheme-create{padding:4px 0}.ps-scheme-create .ps-scheme-section{padding:16px 14px 6px}.ps-scheme-create .ps-scheme-grid{grid-template-columns:1fr;column-gap:0}.ps-scheme-create .ps-scheme-field.full{grid-column:auto}}',
 '#ps-root .ps-form-group input[type=checkbox]{width:auto;padding:0;accent-color:#27833b}#ps-root .ps-form-group input.ps-wac-switch{appearance:none;width:38px;height:22px;border:0;border-radius:99px;background-color:#b8bec8;background-image:radial-gradient(circle,#fff 0 8px,transparent 8.5px);background-repeat:no-repeat;background-size:16px 16px;background-position:3px center;position:relative;padding:0;flex:0 0 auto;cursor:pointer;transition:background-color .15s,background-position .15s}#ps-root .ps-form-group input.ps-wac-switch:checked{background-color:#27833b;background-position:19px center}',
 '#ps-root .ps-cat-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;max-height:130px;overflow:auto;border:1px solid #eee;border-radius:6px;padding:8px}#ps-root .ps-cat-list label{display:flex;align-items:center;gap:6px;color:#555;font-size:12px}',
 '#ps-root .ps-field-list{width:100%;border-collapse:collapse;min-width:0}#ps-root .ps-field-list th,#ps-root .ps-field-list td{position:static;padding:8px;border-bottom:1px solid #eee}',
 '#modal-content.modal-price-fields{width:min(900px,calc(100vw - 32px));max-width:900px;max-height:calc(100vh - 28px);border-radius:14px;overflow:hidden}#modal-content.modal-price-field-editor{width:min(760px,calc(100vw - 32px));max-width:760px;max-height:calc(100vh - 28px);border-radius:14px;overflow:hidden}',
 '#modal-content.modal-price-fields .modal-body,#modal-content.modal-price-field-editor .modal-body{max-height:calc(100vh - 130px);overflow-y:auto;padding:18px 22px 22px}',
 '#modal-content.modal-price-fields .modal-header,#modal-content.modal-price-field-editor .modal-header{padding:17px 22px;border-bottom:1px solid #e8e8ed}',
 '#modal-content.modal-price-fields .modal-footer,#modal-content.modal-price-field-editor .modal-footer{padding:12px 22px;border-top:1px solid #e8e8ed}',
 '.ps-fields-manager{color:#20242b;font-size:13px;line-height:1.5}',
 '.ps-fields-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:14px}',
 '.ps-fields-title{font-size:14px;font-weight:650;color:#252a33}.ps-fields-hint{margin-top:3px;color:#858d98;font-size:11px}',
 '.ps-fields-toolbar-actions{display:flex;align-items:center;gap:9px;flex-shrink:0}.ps-fields-count{color:#858d98;font-size:11px}',
 '.ps-freeze-control{display:inline-flex;align-items:center;gap:6px;color:#687385;font-size:11px;white-space:nowrap}.ps-freeze-select{height:32px;min-width:112px;max-width:180px;padding:0 8px;border:1px solid #dfe3e9;border-radius:8px;background:#fff;color:#303743;font:inherit;cursor:pointer}.ps-freeze-select:focus{outline:2px solid rgba(0,113,227,.14);border-color:#0071e3}.ps-freeze-select:disabled{opacity:.6;cursor:wait}',
 '.ps-fields-add{height:34px;padding:0 13px;border:1px solid #0071e3;border-radius:8px;background:#0071e3;color:#fff;font:inherit;font-weight:600;cursor:pointer}.ps-fields-add:hover{background:#0066cc}',
 '.ps-fields-copy{height:32px;padding:0 10px;border:1px solid #b9d2ef;border-radius:8px;background:#f5f9ff;color:#1769b2;font:inherit;font-size:11px;cursor:pointer;white-space:nowrap}.ps-fields-copy:hover:not(:disabled){background:#eaf3ff}.ps-fields-copy:disabled{opacity:.4;cursor:not-allowed}',
 '#modal-content.modal-price-field-copy{width:min(780px,calc(100vw - 32px));max-width:780px;max-height:calc(100vh - 28px);border-radius:14px;overflow:hidden}#modal-content.modal-price-field-copy .modal-body{max-height:calc(100vh - 130px);overflow-y:auto;padding:18px 22px 22px}#modal-content.modal-price-field-copy .modal-header{padding:17px 22px;border-bottom:1px solid #e8e8ed}#modal-content.modal-price-field-copy .modal-footer{padding:12px 22px;border-top:1px solid #e8e8ed}',
 '.ps-field-copy{display:flex;flex-direction:column;gap:12px;color:#20242b;font-size:13px;line-height:1.5}.ps-field-copy-source{display:flex;align-items:center;gap:12px}.ps-field-copy-source label{flex:0 0 auto;color:#657080;font-size:12px;font-weight:600}.ps-field-copy-source select{flex:1;min-width:0;height:38px;padding:0 10px;border:1px solid #dfe3e9;border-radius:8px;background:#fff;color:#303743;font:inherit}.ps-field-copy-help{padding:10px 12px;border:1px solid #e5e9ef;border-radius:8px;background:#f8fafc;color:#737e8c;font-size:11px;line-height:1.6}.ps-field-copy-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;color:#7a8492;font-size:11px}.ps-field-copy-toolbar button{height:29px;padding:0 9px;border:1px solid #dfe3e9;border-radius:7px;background:#fff;color:#3f4854;font:inherit;cursor:pointer}.ps-field-copy-list{display:flex;flex-direction:column;gap:7px;max-height:46vh;overflow:auto;padding:1px}.ps-field-copy-row{display:grid;grid-template-columns:18px minmax(0,1fr) auto;align-items:center;gap:10px;padding:10px 12px;border:1px solid #e8eaef;border-radius:9px;background:#fff;cursor:pointer}.ps-field-copy-row:hover{border-color:#d5dce6;background:#fcfdff}.ps-field-copy-row.is-existing{opacity:.68;cursor:not-allowed}.ps-field-copy-row.is-existing:hover{border-color:#e8eaef;background:#fff}.ps-field-copy-row>input{margin:0;accent-color:#0071e3}.ps-field-copy-main{min-width:0}.ps-field-copy-top{display:flex;align-items:center;justify-content:space-between;gap:10px}.ps-field-copy-name{font-size:12px;font-weight:650;color:#252a33}.ps-field-copy-key{display:block;margin-top:2px;color:#8a919c;font:10px ui-monospace,SFMono-Regular,Menlo,monospace}.ps-field-copy-meta{margin-top:5px;color:#858d98;font-size:10px}.ps-field-copy-badges{display:flex;align-items:center;justify-content:flex-end;gap:5px;flex-wrap:wrap}.ps-field-copy-badge{display:inline-flex;align-items:center;min-height:20px;padding:2px 7px;border-radius:999px;background:#f1f3f5;color:#626b78;font-size:10px;font-weight:600;white-space:nowrap}.ps-field-copy-badge.type-amount{background:#edf4ff;color:#3769a8}.ps-field-copy-badge.type-percent{background:#f3efff;color:#7554a5}.ps-field-copy-badge.type-formula{background:#f1f2f4;color:#5e6672}.ps-field-copy-badge.type-reference{background:#edf4ff;color:#2769b2}.ps-field-copy-badge.is-wac{background:#edf7f0;color:#267344}.ps-field-copy-badge.is-quote{background:#eef5ff;color:#3569a5}.ps-field-copy-badge.is-system{background:#fff5e7;color:#946200}.ps-field-copy-badge.is-existing{background:#fff5e7;color:#946200}.ps-field-copy-empty{padding:28px 14px;border:1px dashed #dfe3e9;border-radius:9px;text-align:center;color:#858d98;background:#fafbfc}',

 '.ps-field-list{display:flex;flex-direction:column;gap:8px}',
 '.ps-fields-section{margin-top:15px}.ps-fields-section:first-of-type{margin-top:0}.ps-fields-section-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin:0 1px 8px}.ps-fields-section-heading strong{color:#3f4752;font-size:12px;font-weight:700}.ps-fields-section-heading span{color:#8a929d;font-size:11px;line-height:1.45;text-align:right}.ps-system-column-row{background:#fbfcfe}.ps-system-column-mark{cursor:default!important;color:#8a929d;font-size:15px!important}.ps-system-column-row .ps-field-key{color:#9299a4}',
 '.ps-field-row{display:grid;grid-template-columns:34px minmax(0,1fr) auto;align-items:center;gap:12px;padding:12px 13px;border:1px solid #e8eaef;border-radius:11px;background:#fff;transition:border-color .15s,background .15s,box-shadow .15s}',
 '.ps-field-row:hover{border-color:#d8dce3;background:#fcfcfd}.ps-field-row.is-dragging{opacity:.45}.ps-field-row.is-drag-over{border-color:#0071e3;background:#f3f8ff;box-shadow:inset 0 0 0 1px rgba(0,113,227,.12)}',
 '.ps-drag-handle{display:flex;align-items:center;justify-content:center;width:30px;height:36px;border:0;border-radius:7px;background:transparent;color:#a1a7b0;font-size:21px;line-height:1;cursor:grab;touch-action:none}.ps-drag-handle:hover{background:#f0f2f5;color:#626b78}.ps-drag-handle:active{cursor:grabbing}',
 '.ps-field-main{min-width:0}.ps-field-top{display:flex;align-items:center;justify-content:space-between;gap:12px}.ps-field-name{min-width:0;font-size:13px;font-weight:650;color:#252a33}.ps-field-key{display:block;margin-top:2px;color:#8a919c;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
 '.ps-field-badges{display:flex;align-items:center;justify-content:flex-end;gap:5px;flex-wrap:wrap}.ps-field-badge{display:inline-flex;align-items:center;min-height:22px;padding:2px 8px;border-radius:999px;background:#f1f3f5;color:#626b78;font-size:10px;font-weight:600;white-space:nowrap}.ps-field-badge.type-amount{background:#edf4ff;color:#3769a8}.ps-field-badge.type-percent{background:#f3efff;color:#7554a5}.ps-field-badge.type-formula{background:#f1f2f4;color:#5e6672}.ps-field-badge.is-wac{background:#edf7f0;color:#267344}.ps-field-badge.is-quote{background:#eef5ff;color:#3569a5}.ps-field-badge.is-system{background:#fff5e7;color:#946200}',
 '.ps-field-badge.type-reference{background:#edf4ff;color:#2769b2}.ps-reference-preview{margin-top:10px;padding:10px;border:1px solid #e7edf5;border-radius:9px;background:#fafcff}.ps-reference-preview-title{font-size:12px;font-weight:650;color:#344256}.ps-reference-preview-note{margin:5px 0 8px;color:#7c8796;font-size:11px}.ps-reference-preview-table{overflow:auto}.ps-reference-preview-table table{width:100%;border-collapse:collapse;font-size:11px}.ps-reference-preview-table th,.ps-reference-preview-table td{padding:6px 8px;border-bottom:1px solid #edf0f4;text-align:left;white-space:nowrap}.ps-reference-preview-table th{background:#f2f5fa;color:#667085;font-weight:600}',
 '.ps-field-meta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:8px}.ps-field-category{display:inline-flex;padding:3px 7px;border:1px solid #eceef2;border-radius:6px;background:#fafbfc;color:#737b87;font-size:10px}.ps-field-category.all{background:#f5f5f7;border-color:#f5f5f7}',
 '.ps-field-actions{display:flex;align-items:center;gap:6px}.ps-field-action{height:30px;padding:0 10px;border:1px solid #dfe3e9;border-radius:7px;background:#fff;color:#3f4752;font:inherit;font-size:12px;cursor:pointer}.ps-field-action:hover{background:#f5f7f9}.ps-field-action.danger{color:#c33;border-color:#f0d7d7}.ps-field-action.danger:hover{background:#fff5f5}',
 '.ps-field-row.is-hidden{background:#fafbfc;opacity:.62}.ps-field-row.is-hidden .ps-field-name,.ps-field-row.is-hidden .ps-field-key{color:#9299a4}',
 '.ps-field-visibility{position:relative;display:inline-flex;align-items:center;flex:0 0 auto;width:34px;height:20px;cursor:pointer}',
 '.ps-field-visibility input{position:absolute;width:0;height:0;opacity:0}',
 '.ps-field-visibility-slider{position:absolute;inset:0;border-radius:999px;background:#cfd4dc;transition:background .15s}',
 '.ps-field-visibility-slider:before{content:"";position:absolute;left:3px;top:3px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.16);transition:transform .15s}',
 '.ps-field-visibility input:checked+.ps-field-visibility-slider{background:#16834a}',
 '.ps-field-visibility input:checked+.ps-field-visibility-slider:before{transform:translateX(14px)}',
 '.ps-field-visibility input:focus-visible+.ps-field-visibility-slider{outline:2px solid rgba(0,113,227,.35);outline-offset:2px}',
 '.ps-field-visibility input:disabled+.ps-field-visibility-slider{opacity:.5;cursor:not-allowed}',
 '.ps-fields-show-all{height:32px;padding:0 9px;border:1px solid #dfe3e9;border-radius:8px;background:#fff;color:#3f4752;font:inherit;font-size:11px;cursor:pointer;white-space:nowrap}.ps-fields-show-all:hover:not(:disabled){background:#f5f7f9}.ps-fields-show-all:disabled{opacity:.4;cursor:not-allowed}',
 '.ps-fields-empty{padding:30px 16px;border:1px dashed #dfe3e9;border-radius:10px;text-align:center;color:#858d98;background:#fafbfc}.ps-fields-footnote{margin-top:12px;padding:0 2px;color:#858d98;font-size:11px}',
 '.ps-field-editor{display:flex;flex-direction:column;gap:13px;color:#20242b;font-size:13px;line-height:1.5}.ps-editor-intro{color:#858d98;font-size:12px;margin:0 1px 1px}',
 '.ps-editor-section{padding:14px 15px;border:1px solid #e8eaef;border-radius:11px;background:#fff}.ps-editor-section-title{margin-bottom:12px;color:#252a33;font-size:13px;font-weight:650}',
 '.ps-editor-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 14px}.ps-editor-control{display:flex;flex-direction:column;gap:6px;min-width:0}.ps-editor-control label{color:#6e7682;font-size:11px;font-weight:600}',
 '.ps-editor-control input,.ps-editor-control select,.ps-editor-control textarea{width:100%;min-height:36px;border:1px solid #dfe3e9;border-radius:8px;padding:7px 10px;background:#fff;color:#252a33;font:inherit;box-shadow:none}.ps-editor-control input:focus,.ps-editor-control select:focus,.ps-editor-control textarea:focus{outline:0;border-color:#7db4ed;box-shadow:0 0 0 3px rgba(0,113,227,.10)}.ps-editor-control input:disabled{background:#f6f7f9;color:#858d98}.ps-editor-control textarea{min-height:92px;resize:vertical}',
 '.ps-editor-help{color:#858d98;font-size:11px;line-height:1.55}.ps-category-chips{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;max-height:190px;overflow:auto}',
 '.ps-category-chip{display:flex;align-items:center;gap:7px;min-width:0;padding:8px 9px;border:1px solid #eceef2;border-radius:8px;background:#fafbfc;color:#525b67;font-size:11px;cursor:pointer}.ps-category-chip:has(input:checked){border-color:#a9c9eb;background:#f2f8ff;color:#245e99}.ps-category-chip input{margin:0;accent-color:#0071e3}',
 '.ps-category-toolbar{display:flex;align-items:center;justify-content:flex-end;margin-bottom:7px}.ps-category-select-all{display:inline-flex;align-items:center;gap:6px;padding:5px 9px;border:1px solid #dfe3e9;border-radius:7px;background:#fff;color:#3f4854;font:inherit;font-size:11px;cursor:pointer}.ps-category-select-all:hover{background:#f4f8fc;border-color:#b9cde3}.ps-category-select-all .ps-checkmark{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border:1px solid #b9c1cc;border-radius:4px;color:#fff;font-size:10px}.ps-category-select-all.is-all .ps-checkmark{background:#0071e3;border-color:#0071e3}',
 '.ps-percent-setting{padding:12px;border:1px solid #e8eaef;border-radius:9px;background:#fafbfc}.ps-percent-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.ps-percent-label{min-width:92px;color:#586170;font-size:12px;font-weight:600}.ps-percent-input-wrap{display:inline-flex;align-items:center;gap:0}.ps-percent-input{width:140px!important;min-height:36px;border:1px solid #dfe3e9;border-right:0;border-radius:8px 0 0 8px;padding:7px 10px;background:#fff;color:#252a33;font:inherit}.ps-percent-suffix{display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:36px;border:1px solid #dfe3e9;border-radius:0 8px 8px 0;background:#f3f5f8;color:#687385}.ps-percent-apply{height:36px;padding:0 12px;border:1px solid #cfd6e0;border-radius:8px;background:#fff;color:#354052;font:inherit;font-size:12px;cursor:pointer}.ps-percent-apply:hover{border-color:#8bb9e8;background:#f3f8ff}.ps-percent-hint{margin-top:8px;color:#858d98;font-size:11px;line-height:1.55}', '.ps-editor-switch-line{display:flex;align-items:center;justify-content:space-between;gap:14px}.ps-editor-switch-copy{min-width:0}.ps-editor-switch-copy strong{display:block;color:#303743;font-size:12px}.ps-editor-switch-copy p{margin:4px 0 0;color:#858d98;font-size:11px;line-height:1.55}',
 '.ps-editor-switch-line input.ps-wac-switch{appearance:none;width:40px;height:23px;border:0;border-radius:99px;background-color:#b8bec8;background-image:radial-gradient(circle,#fff 0 8px,transparent 8.5px);background-repeat:no-repeat;background-size:16px 16px;background-position:3px center;position:relative;padding:0;flex:0 0 auto;cursor:pointer;transition:background-color .15s,background-position .15s}.ps-editor-switch-line input.ps-wac-switch:checked{background-color:#27833b;background-position:21px center}',
 '.ps-editor-formula-help{margin-top:8px;color:#858d98;font-size:11px;line-height:1.6}.ps-formula-preview{margin-top:10px;padding:10px 12px;border:1px solid #e6eaf0;border-radius:8px;background:#fafbfc;font-size:12px;line-height:1.6}.ps-formula-preview-head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.ps-formula-preview-ok{color:#16803c;font-weight:650}.ps-formula-preview-result{color:#273444;font-weight:650}.ps-formula-preview-meta{margin-top:3px;color:#818a96;font-size:11px}.ps-formula-preview-error{color:#c43c3c;font-size:12px}.ps-field-modal-btn{height:34px;padding:0 14px;border:1px solid #dfe3e9;border-radius:8px;background:#fff;color:#4b5563;font:inherit;font-size:12px;cursor:pointer}.ps-field-modal-btn.primary{background:#0071e3;border-color:#0071e3;color:#fff;font-weight:600}.ps-field-modal-btn:hover{filter:brightness(.98)}',
 '.ps-formula-palette{display:flex;flex-direction:column;gap:10px;margin-bottom:10px}.ps-formula-palette-title{margin-bottom:6px;color:#6e7682;font-size:11px;font-weight:650}.ps-formula-chips{display:flex;flex-wrap:wrap;gap:6px;max-height:118px;overflow:auto;padding:1px}.ps-formula-token{display:inline-flex;align-items:center;gap:5px;min-height:28px;padding:4px 8px;border:1px solid #e3e7ed;border-radius:7px;background:#f8fafc;color:#3e4855;font:inherit;font-size:11px;cursor:pointer}.ps-formula-token:hover{border-color:#8bb9e8;background:#f0f7ff;color:#145c9e}.ps-formula-token code{color:#7d8794;font-size:10px}.ps-formula-operators .ps-formula-token{min-width:31px;justify-content:center;font-size:14px;font-weight:650}.ps-formula-empty{color:#9aa1aa;font-size:11px;padding:5px 0}',
 '.ps-category-formula-list{display:flex;flex-direction:column;gap:10px}.ps-category-formula-row{border:1px solid #e5e9ef;border-radius:9px;padding:10px;background:#fff}.ps-category-formula-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:7px;color:#303743;font-size:12px}.ps-category-formula-input{width:100%;min-height:64px;resize:vertical;border:1px solid #dfe3e9;border-radius:7px;padding:8px 10px;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#263445;background:#fbfcfe}.ps-category-formula-input:focus{outline:none;border-color:#6aa5e8;box-shadow:0 0 0 2px rgba(0,113,227,.1)}.ps-category-formula-preview{margin-top:6px;color:#818a96;font-size:11px;min-height:16px}',
 '.ps-formula-rules-title{display:flex;align-items:center;justify-content:space-between;gap:12px}.ps-formula-rules-title .ps-btn{font-size:12px;padding:6px 10px}.ps-formula-rules-list{display:flex;flex-direction:column;gap:12px}.ps-formula-rule-card{border:1px solid #dfe5ee;border-radius:10px;padding:11px;background:#fff}.ps-formula-rule-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:9px;color:#303743}.ps-formula-rule-top>div{display:flex;gap:8px}.ps-formula-rule-grid{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(300px,1fr);gap:10px}.ps-formula-rule-editor,.ps-formula-rule-categories{border:1px solid #e3e8f0;border-radius:9px;padding:10px;min-width:0}.ps-formula-rule-section-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}.ps-formula-rule-input{width:100%;min-height:112px;resize:vertical;border:1px solid #d9e0ea;border-radius:8px;padding:10px;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;color:#263445;background:#fbfcfe}.ps-formula-rule-input[contenteditable="true"]{white-space:pre-wrap;overflow-wrap:anywhere;cursor:text;outline:none;overflow:auto}.ps-formula-rule-input[contenteditable="true"]:empty:before{content:attr(data-placeholder);color:#9aa3af;pointer-events:none}.ps-formula-field-token{display:inline-flex;align-items:center;gap:4px;margin:0 2px;padding:1px 4px 1px 7px;border:1px solid #cfe0f3;border-radius:6px;background:#edf5ff;color:#315a7d;white-space:nowrap;vertical-align:baseline;user-select:all}.ps-formula-field-token-label{pointer-events:none}.ps-formula-field-token.is-missing{border-color:#efb3aa;background:#fff2ef;color:#a33b30}.ps-formula-field-token.is-missing .ps-formula-field-token-remove{color:#a33b30}.ps-formula-field-token-remove{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border:0;border-radius:4px;background:transparent;color:#70839a;font:inherit;line-height:1;cursor:pointer;padding:0}.ps-formula-field-token-remove:hover{background:#dceafa;color:#1c5c99}.ps-formula-rule-input:focus,.ps-rule-category-search:focus{outline:none;border-color:#6aa5e8;box-shadow:0 0 0 2px rgba(0,113,227,.1)}.ps-formula-rule-preview{margin-top:7px;min-height:16px;color:#818a96;font-size:11px}.ps-rule-category-search{width:100%;height:31px;margin-top:8px;border:1px solid #dfe3e9;border-radius:7px;padding:5px 9px;font:inherit;font-size:12px}.ps-rule-category-toolbar{display:flex;align-items:center;gap:12px;margin:7px 0;color:#1671c9;font-size:12px}.ps-rule-category-toolbar button{border:0;background:none;padding:0;color:#1671c9;cursor:pointer}.ps-rule-category-toolbar span{margin-left:auto;color:#818a96}.ps-rule-category-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px 10px;border:1px solid #e5e9ef;border-radius:8px;padding:8px;max-height:125px;overflow:auto}.ps-rule-category-option{display:flex;align-items:center;gap:7px;min-width:0;font-size:12px;cursor:pointer}.ps-rule-category-option.is-disabled{opacity:.4;cursor:not-allowed}.ps-rule-category-option input{accent-color:#1677df}.ps-formula-rule-summary{display:flex;align-items:center;gap:10px;margin-top:8px;padding:8px 10px;border:1px solid #e5e9ef;border-radius:8px;background:#f8fafc;min-width:0}.ps-formula-rule-summary>strong{white-space:nowrap;font-size:11px}.ps-formula-rule-chips{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}.ps-rule-category-chip{border:1px solid #d4e3f4;background:#eef6ff;color:#34516e;border-radius:6px;padding:3px 7px;font:inherit;font-size:11px;cursor:pointer}.ps-rule-category-chip span{margin-left:4px;color:#6f8195}.ps-formula-rule-summary-note{margin-left:auto;color:#818a96;font-size:11px;white-space:nowrap}.ps-formula-rule-card .ps-field-action.danger{color:#c43b36}.ps-formula-fx-info{margin-top:10px;padding:10px 12px;border:1px solid #dce7f3;border-radius:8px;background:#f4f8fc;color:#40566f;font-size:12px;line-height:1.5}.ps-formula-fx-info .ps-editor-help{margin-top:3px}@media(max-width:760px){.ps-formula-rule-grid{grid-template-columns:1fr}.ps-formula-rule-summary{align-items:flex-start;flex-wrap:wrap}.ps-formula-rule-summary-note{width:100%;margin-left:0}.ps-rule-category-list{grid-template-columns:1fr}}',
 '@media(max-width:640px){#modal-content.modal-price-fields .modal-body,#modal-content.modal-price-field-editor .modal-body,#modal-content.modal-price-field-copy .modal-body{padding:13px}.ps-fields-toolbar{align-items:flex-start;flex-direction:column}.ps-fields-toolbar-actions{flex-wrap:wrap}.ps-field-row{grid-template-columns:30px minmax(0,1fr);gap:8px}.ps-field-actions{grid-column:2;justify-content:flex-end}.ps-field-top{align-items:flex-start;flex-direction:column}.ps-field-badges{justify-content:flex-start}.ps-editor-grid,.ps-category-chips{grid-template-columns:1fr}.ps-editor-switch-line{align-items:flex-start}.ps-field-copy-source{align-items:flex-start;flex-direction:column}.ps-field-copy-source select{width:100%}.ps-field-copy-row{grid-template-columns:18px minmax(0,1fr)}.ps-field-copy-badges{grid-column:2;justify-content:flex-start}}',
 '.ps-version{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid #eee}.ps-version-meta{color:#888;font-size:11px;margin-top:4px}.ps-version-actions{display:flex;align-items:center;gap:7px;flex:0 0 auto}.ps-version-diff-summary{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 13px}.ps-version-diff-pill{padding:5px 9px;border:1px solid #e4e8ee;border-radius:7px;background:#f8fafc;color:#4b5563;font-size:11px}.ps-version-diff-section{margin:14px 0 8px;color:#303743;font-size:13px;font-weight:650}.ps-version-diff-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}.ps-version-diff-table th{position:sticky;top:0;background:#f6f8fa;color:#657080;font-weight:600;text-align:left}.ps-version-diff-table th,.ps-version-diff-table td{padding:8px 9px;border-bottom:1px solid #edf0f3;vertical-align:top;overflow-wrap:anywhere}.ps-version-diff-table td:nth-last-child(2){background:#fff8f7;color:#9b3434}.ps-version-diff-table td:last-child{background:#f4fbf6;color:#17683a}.ps-version-diff-muted{color:#9299a3}.ps-version-diff-pagination{display:flex;align-items:center;justify-content:center;gap:12px;padding:12px 0;color:#687385;font-size:12px}.ps-version-diff-empty{padding:18px;text-align:center;color:#858d98;border:1px dashed #dfe4eb;border-radius:8px}.ps-version-diff-table-wrap{max-height:48vh;overflow:auto;border:1px solid #e8ecf1;border-radius:8px}@media(max-width:640px){.ps-version{align-items:flex-start;flex-direction:column}.ps-version-actions{width:100%;justify-content:flex-end}.ps-version-diff-table{min-width:620px}}',
 '@media(max-width:900px){#ps-root .ps-head{flex-direction:column}#ps-root .ps-table-wrap{max-height:none}#ps-root .ps-select{min-width:180px}}',
 // Price-only workspace: available height, wrapping context and one table scroll surface.
 ".content:has(> #content-inner > #ps-root)>#content-inner{height:100%;display:flex;flex-direction:column}#ps-root,#ps-root #ps-main,#ps-root #ps-scheme-view-host,#ps-root .ps-scheme-view,#ps-root .ps-scheme-view>.ps-card{display:flex;flex-direction:column;flex:1 1 auto;min-width:0;min-height:0}#ps-root .ps-toolbar,#ps-root .ps-warning,#ps-root .ps-bottom{flex:0 0 auto}#ps-root .ps-toolbar{flex-wrap:wrap;gap:4px 12px;padding:6px 10px}#ps-root .ps-toolbar-primary{display:grid;grid-template-columns:max-content minmax(180px,230px) max-content;flex:0 0 auto;max-width:100%}#ps-root .ps-toolbar-primary>label{white-space:nowrap}#ps-root .ps-toolbar-primary>.ps-actions{flex-wrap:nowrap}#ps-root .ps-select{min-width:min(230px,100%);max-width:100%}#ps-root .ps-meta{order:2;flex:1 1 260px;min-width:0;flex-wrap:wrap;overflow:visible;padding-top:0}#ps-root .ps-channel-switcher{order:1;flex:0 1 auto;min-width:0;max-width:100%;flex-wrap:wrap}#ps-root .ps-channel-buttons{flex-wrap:wrap;min-width:0}#ps-root .ps-pill{white-space:normal;overflow-wrap:anywhere}#ps-root .ps-scheme-view>.ps-card>.ps-table-wrap{flex:1 1 auto;min-height:0;max-height:none;overscroll-behavior:contain}#ps-root .ps-bottom{gap:8px;flex-wrap:wrap}#ps-root .ps-bottom span:last-child{white-space:nowrap} @media(max-width:1100px){#ps-root .ps-toolbar-primary{display:flex;flex-wrap:wrap;width:100%}#ps-root .ps-toolbar-primary>.ps-actions{flex-wrap:wrap}} @media(max-height:480px){.content:has(> #content-inner > #ps-root)>#content-inner{height:auto}#ps-root .ps-scheme-view>.ps-card>.ps-table-wrap{min-height:180px;max-height:55vh}}",
 '#ps-root .ps-projected-wac{cursor:pointer;transition:color .12s ease}#ps-root .ps-projected-wac:hover{color:#1769c2}#ps-root .ps-projected-wac:focus-visible{outline:2px solid rgba(0,113,227,.35);outline-offset:-2px}',
 '#ps-root .ps-calc-hover{cursor:pointer}#ps-root .ps-calc-hover:hover{background:rgba(0,113,227,.055)}#ps-root .ps-calc-hover:focus-within{outline:2px solid rgba(0,113,227,.25);outline-offset:-2px}',
 '#ps-calculation-popover{position:fixed;z-index:10070;display:block;box-sizing:border-box;width:min(350px,calc(100vw - 24px));max-height:calc(100vh - 24px);padding:0;background:rgba(255,255,255,.96);-webkit-backdrop-filter:blur(22px) saturate(180%);backdrop-filter:blur(22px) saturate(180%);border:1px solid rgba(255,255,255,.92);border-radius:16px;box-shadow:0 16px 46px rgba(15,23,42,.18),0 2px 8px rgba(15,23,42,.06);color:#1d1d1f;font-size:12px;line-height:1.45;opacity:0;visibility:hidden;transform:translateY(4px);transition:opacity .13s ease,transform .13s ease,visibility .13s ease;pointer-events:none;overscroll-behavior:contain}',
 '#ps-calculation-popover.visible{opacity:1;visibility:visible;transform:translateY(0);pointer-events:auto}#ps-calculation-popover::before{content:"";position:absolute;top:-6px;left:var(--ps-calc-arrow-x,50%);width:11px;height:11px;transform:translateX(-50%) rotate(45deg);background:#fff;border-top:1px solid rgba(255,255,255,.95);border-left:1px solid rgba(255,255,255,.95)}#ps-calculation-popover.is-above::before{top:auto;bottom:-6px;transform:translateX(-50%) rotate(225deg)}',
 '#ps-calculation-popover .ps-calc-popover-scroll{max-height:calc(100vh - 54px);overflow:auto;padding:15px 16px 14px;box-sizing:border-box}',
 '#ps-calculation-popover .ps-calc-popover-head{display:flex;align-items:center;gap:9px;padding:0 0 11px;margin-bottom:11px;border-bottom:1px solid #eceef2}',
 '#ps-calculation-popover .ps-calc-icon{width:30px;height:30px;border-radius:9px;background:#e8f6ed;color:#16834b;display:flex;align-items:center;justify-content:center;font-weight:750;font-size:12px}',
 '#ps-calculation-popover .ps-calc-head-copy{display:flex;flex:1;min-width:0;flex-direction:column;gap:2px}#ps-calculation-popover .ps-calc-head-copy strong{font-size:14px;font-weight:700}#ps-calculation-popover .ps-calc-head-copy span{font-size:11px;color:#858d98}',
 '#ps-calculation-popover .ps-calc-badge{flex:none;border-radius:20px;padding:4px 8px;background:#eaf7ef;color:#16834b;font-size:10px;font-weight:650}',
 '#ps-calculation-popover .ps-calc-section{margin:10px 0 0}#ps-calculation-popover .ps-calc-label{font-size:11px;font-weight:700;color:#626b78;margin-bottom:6px}',
 '#ps-calculation-popover .ps-calc-formula,#ps-calculation-popover .ps-calc-process{padding:10px 11px;border-radius:9px;background:#f4f6fa;color:#263448;font-size:12px;font-weight:650;overflow-wrap:anywhere}',
 '#ps-calculation-popover .ps-calc-inputs{border:1px solid #edf0f4;border-radius:9px;padding:4px 10px}',
 '#ps-calculation-popover .ps-calc-input-row{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px solid #f0f1f4}#ps-calculation-popover .ps-calc-input-row:last-child{border-bottom:0}',
 '#ps-calculation-popover .ps-calc-input-row span{color:#7b8491;min-width:0}#ps-calculation-popover .ps-calc-input-row strong{color:#242a33;text-align:right;overflow-wrap:anywhere}',
 '#ps-calculation-popover .ps-calc-nested-tree{margin:5px 0 4px 10px;padding:6px 8px;border-left:2px solid #dbe7f5;background:#f7faff;border-radius:0 7px 7px 0}.ps-calc-nested-formula{font-size:11px;color:#45617f;line-height:1.5}.ps-calc-nested-inputs{margin-top:4px}.ps-calc-nested-row{display:flex;justify-content:space-between;gap:8px;font-size:11px;color:#687385;padding:2px 0}.ps-calc-nested-process{margin-top:4px;font-size:10px;color:#8b95a3;line-height:1.45;word-break:break-word}#ps-calculation-popover .ps-calc-nested{margin:0 0 5px;padding:4px 7px;background:#f8f9fb;border-radius:6px;color:#89919c;font-size:10px}',
 '#ps-calculation-popover .ps-calc-result{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:13px;padding:10px 11px;border-radius:10px;background:#e8f6ed;color:#176b3b}#ps-calculation-popover .ps-calc-result strong{font-size:16px;font-weight:750;text-align:right;overflow-wrap:anywhere}',
 '#ps-calculation-popover .ps-calc-manual{padding:10px;border-radius:9px;background:#f5f6f8;color:#687384}#ps-calculation-popover .ps-calc-error{margin-top:9px;padding:8px 10px;border-radius:8px;background:#fff4e5;color:#a15c00;font-size:11px}#ps-calculation-popover .ps-calc-foot{margin-top:8px;color:#8b929d;font-size:10px}',
 '@media(max-width:480px){#ps-calculation-popover{width:min(330px,calc(100vw - 16px))}#ps-calculation-popover .ps-calc-popover-scroll{padding:13px}}',
 '#ps-projected-wac-popover{position:fixed;z-index:10060;display:block;box-sizing:border-box;width:min(360px,calc(100vw - 24px));max-height:calc(100vh - 24px);padding:0;background:rgba(255,255,255,.92);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);border:1px solid rgba(255,255,255,.88);border-radius:17px;box-shadow:0 18px 52px rgba(15,23,42,.20),0 2px 8px rgba(15,23,42,.06);color:#1d1d1f;font-size:12px;line-height:1.45;opacity:0;visibility:hidden;transform:translateY(4px);transition:opacity .14s ease,transform .14s ease,visibility .14s ease;pointer-events:none}',
 '#ps-projected-wac-popover.visible{opacity:1;visibility:visible;transform:translateY(0);pointer-events:auto}',
 '#ps-projected-wac-popover::before{content:"";position:absolute;top:-6px;left:var(--ps-wac-arrow-x,50%);width:11px;height:11px;transform:translateX(-50%) rotate(45deg);background:rgba(255,255,255,.96);border-top:1px solid rgba(255,255,255,.92);border-left:1px solid rgba(255,255,255,.92)}#ps-projected-wac-popover.is-above::before{top:auto;bottom:-6px;transform:translateX(-50%) rotate(225deg)}',
 '#ps-projected-wac-popover .ps-wac-popover-scroll{max-height:calc(100vh - 54px);overflow-y:auto;overscroll-behavior:contain;padding:15px 16px 14px;box-sizing:border-box}',
 '#ps-projected-wac-popover .ps-wac-popover-head{display:flex;align-items:center;gap:10px;margin:0 0 12px;padding:0 1px 11px;border-bottom:1px solid rgba(60,64,67,.10)}',
 '#ps-projected-wac-popover .ps-wac-title-mark{display:flex;align-items:center;justify-content:center;flex:0 0 28px;width:28px;height:28px;border-radius:9px;background:#e8f7ed;color:#16834a;font-size:12px}#ps-projected-wac-popover .ps-wac-title-mark.is-warning{background:#fff3dc;color:#b7791f}',
 '#ps-projected-wac-popover .ps-wac-title-copy{display:flex;min-width:0;flex-direction:column;gap:1px}#ps-projected-wac-popover .ps-wac-title-copy strong{font-size:14px;font-weight:700;letter-spacing:-.01em;color:#202124}#ps-projected-wac-popover .ps-wac-title-copy span{font-size:10px;color:#8b929c;font-variant-numeric:tabular-nums}',
 '#ps-projected-wac-popover .ps-wac-section{margin:0 0 11px;padding:0 0 11px;border-bottom:1px solid rgba(60,64,67,.10)}#ps-projected-wac-popover .ps-wac-result-section{margin-bottom:7px;padding-bottom:0;border-bottom:0}',
 '#ps-projected-wac-popover .ps-wac-section-head{display:flex;align-items:center;gap:8px;margin:0 0 7px;padding:6px 8px;border-radius:9px;background:rgba(244,246,249,.88);color:#303743;font-size:12px}#ps-projected-wac-popover .ps-wac-section-head strong{font-weight:700}',
 '#ps-projected-wac-popover .ps-wac-section-icon{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;background:#e8f7ed;color:#16834a;font-size:14px;font-weight:700}#ps-projected-wac-popover .ps-wac-section-icon.is-blue{background:#eaf2ff;color:#2872d6}#ps-projected-wac-popover .ps-wac-section-icon.is-result{background:#e8f7ed;color:#16834a}',
 '#ps-projected-wac-popover .ps-wac-metric{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:4px 2px;font-variant-numeric:tabular-nums}#ps-projected-wac-popover .ps-wac-metric>span{min-width:0;color:#727983;font-size:11px}#ps-projected-wac-popover .ps-wac-metric>strong{max-width:68%;color:#202124;font-size:12px;font-weight:650;text-align:right;white-space:normal;overflow-wrap:anywhere}#ps-projected-wac-popover .ps-wac-metric.is-emphasis>strong{font-weight:750;color:#17191c}',
 '#ps-projected-wac-popover .ps-wac-arrival-group{padding:2px 0 8px}#ps-projected-wac-popover .ps-wac-arrival-date{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:2px 2px 7px;color:#727983;font-size:11px}#ps-projected-wac-popover .ps-wac-arrival-date strong{color:#202124;font-size:12px;font-weight:700;font-variant-numeric:tabular-nums}',
 '#ps-projected-wac-popover .ps-wac-arrival-summary{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin:0 0 8px;padding:8px;border-radius:9px;background:rgba(247,249,252,.92)}#ps-projected-wac-popover .ps-wac-arrival-summary>div{display:flex;flex-direction:column;gap:3px;min-width:0}#ps-projected-wac-popover .ps-wac-arrival-summary span{color:#7a838f;font-size:10px}#ps-projected-wac-popover .ps-wac-arrival-summary strong{color:#27303b;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}',
 '#ps-projected-wac-popover .ps-wac-batch-card{margin:7px 0 0;padding:8px 9px;border:1px solid rgba(222,228,237,.9);border-radius:10px;background:rgba(255,255,255,.72)}#ps-projected-wac-popover .ps-wac-batch-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px;color:#7b8490;font-size:10px}#ps-projected-wac-popover .ps-wac-batch-tag{display:inline-block;max-width:75%;padding:3px 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:999px;background:#eaf2ff;color:#245fb5;font-size:10px;font-weight:700;font-variant-numeric:tabular-nums}',
 '#ps-projected-wac-popover .ps-wac-batch-metrics .ps-wac-metric{padding:3px 0}#ps-projected-wac-popover .ps-wac-batch-metrics .ps-wac-metric>span{font-size:10px}#ps-projected-wac-popover .ps-wac-batch-metrics .ps-wac-metric>strong{font-size:11px}',
 '#ps-projected-wac-popover .ps-wac-result-highlight{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 11px;border-radius:10px;background:linear-gradient(100deg,#eaf8ef,#def4e6);color:#225d3a}#ps-projected-wac-popover .ps-wac-result-highlight>span{font-size:11px;font-weight:600}#ps-projected-wac-popover .ps-wac-result-highlight>strong{font-size:17px;line-height:1.25;font-weight:800;color:#167044;text-align:right;font-variant-numeric:tabular-nums}#ps-projected-wac-popover .ps-wac-result-highlight.is-unavailable{background:#f3f4f6;color:#737983}#ps-projected-wac-popover .ps-wac-result-highlight.is-unavailable>strong{color:#737983;font-size:15px}',
 '#ps-projected-wac-popover .ps-wac-final-stock{margin-top:5px}#ps-projected-wac-popover .ps-wac-warning{display:flex;flex-direction:column;gap:3px;margin:0 0 10px;padding:9px 10px;border:1px solid #f2d59b;border-radius:9px;background:rgba(255,248,231,.96);color:#8a5c13}#ps-projected-wac-popover .ps-wac-warning strong{font-size:11px;font-weight:750}#ps-projected-wac-popover .ps-wac-warning span{font-size:11px;line-height:1.5}',
 '#ps-projected-wac-popover .ps-wac-warning-list{margin:8px 0 0;padding:8px 9px;border:1px solid #f2d59b;border-radius:9px;background:rgba(255,250,239,.88);color:#8a5c13}#ps-projected-wac-popover .ps-wac-warning-list>strong{display:block;margin-bottom:4px;font-size:10px}#ps-projected-wac-popover .ps-wac-warning-list>div{display:flex;justify-content:space-between;gap:8px;padding:3px 0;font-size:10px}#ps-projected-wac-popover .ps-wac-warning-list>div span:last-child{text-align:right;font-variant-numeric:tabular-nums}',
 '#ps-projected-wac-popover .ps-wac-unmet{margin-top:7px;padding:7px 9px;border-radius:8px;background:#fff6e7;color:#9a650d;font-size:10px}#ps-projected-wac-popover .ps-wac-unmet strong{font-variant-numeric:tabular-nums}',
 '#ps-projected-wac-popover .ps-wac-empty{padding:12px 8px;border:1px dashed #d9dee7;border-radius:8px;color:#858d98;text-align:center;font-size:11px}#ps-projected-wac-popover .ps-wac-cost-source{padding-top:5px;color:#9aa1aa;font-size:10px}',
 '@media(max-width:480px){#ps-projected-wac-popover{width:min(340px,calc(100vw - 16px))}#ps-projected-wac-popover .ps-wac-popover-scroll{padding:13px 13px 12px}}',
 "#ps-root .ps-compare-controls{display:inline-flex;align-items:center;gap:6px}#ps-root .ps-compare-open[hidden]{display:none}#ps-root .ps-compare-toggle[aria-pressed=\"true\"]{background:#f5f7fa;color:#34516c;border-color:#ccd6e1}#ps-root .ps-compare-open:not(:disabled){color:#0068d2;border-color:#9dc7f5;background:#f0f7ff}#ps-root .ps-compare-choice{appearance:auto;accent-color:#0071e3;width:14px;height:14px;margin:0 7px 0 0;vertical-align:-2px;cursor:pointer}#ps-root td.ps-sku:has(>.ps-compare-choice){text-align:left}#ps-root .ps-compare-choice:disabled{cursor:not-allowed;opacity:.4}#ps-root .ps-compare-choice:focus-visible,#ps-root .ps-compare-dialog button:focus-visible,#ps-root .ps-compare-dialog input:focus-visible{outline:2px solid #0071e3;outline-offset:3px}#ps-root .ps-compare-dialog{box-sizing:border-box;width:min(1040px,calc(100vw - 32px));max-width:none;max-height:calc(100vh - 40px);padding:0;overflow:hidden;border:1px solid #e0e2e7;border-radius:16px;background:#fff;color:#1d1d1f;box-shadow:0 22px 70px rgba(22,31,49,.22);margin:auto}#ps-root .ps-compare-dialog::backdrop{background:rgba(27,39,54,.30)}#ps-root .ps-compare-header{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 20px 14px;border-bottom:1px solid #eceef2}#ps-root .ps-compare-header h2{margin:0 0 4px;font-size:19px;font-weight:680;letter-spacing:-.02em}#ps-root .ps-compare-context{font-size:12px;color:#686f79;overflow-wrap:anywhere}#ps-root .ps-compare-options{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:11px 20px;color:#6b7280;font-size:12px}#ps-root .ps-compare-options label{display:flex;align-items:center;gap:6px;color:#303a48;white-space:nowrap;cursor:pointer}#ps-root .ps-compare-options input{accent-color:#0071e3}#ps-root .ps-compare-scroll{max-height:min(67vh,640px);overflow:auto;overscroll-behavior:contain;margin:0 16px 18px;border:1px solid #e7e9ed;border-radius:10px;outline-offset:2px}#ps-root .ps-compare-dialog table{width:100%;min-width:100%;table-layout:auto;font-size:13px;border-collapse:separate;border-spacing:0}#ps-root .ps-compare-dialog th,#ps-root .ps-compare-dialog td{width:auto;min-width:138px;max-width:240px;padding:10px 14px;white-space:normal;overflow-wrap:anywhere;text-align:left;vertical-align:top;font-variant-numeric:tabular-nums}#ps-root .ps-compare-dialog thead th{position:sticky;top:0;background:#f5f6f8;z-index:3;color:#27303a;font-weight:650}#ps-root .ps-compare-dialog th:first-child{left:0;min-width:170px;max-width:260px}#ps-root .ps-compare-dialog tbody th{position:sticky;top:auto;left:0;z-index:2;background:#fff;color:#515d6b;font-weight:550}#ps-root .ps-compare-dialog thead th:first-child{z-index:4}#ps-root .ps-compare-dialog tbody td{color:#20252c}#ps-root .ps-compare-value{font-weight:550}#ps-root .ps-compare-detail{font-size:11px;color:#747e8b;margin-top:3px;line-height:1.4}#ps-root .ps-compare-dialog tbody tr:hover td,#ps-root .ps-compare-dialog tbody tr:hover th{background:#f8faff}#ps-root .ps-compare-dialog tr:last-child td,#ps-root .ps-compare-dialog tr:last-child th{border-bottom:none}#ps-root .ps-compare-matrix[data-ps-differences=\"true\"] tr[data-ps-compare-equal=\"1\"]{display:none}#ps-root .ps-compare-empty{padding:24px;color:#626b78;text-align:center}#ps-root .ps-compare-empty[hidden]{display:none}@media(max-width:600px){#ps-root .ps-compare-dialog{width:calc(100vw - 16px);max-height:calc(100vh - 20px)}#ps-root .ps-compare-header{padding:14px 12px}#ps-root .ps-compare-options{padding:10px 12px}#ps-root .ps-compare-scroll{margin:0 8px 10px;max-height:59vh}#ps-root .ps-compare-dialog th,#ps-root .ps-compare-dialog td{min-width:120px;padding:9px 10px}#ps-root .ps-compare-dialog th:first-child{min-width:115px;max-width:155px}}",
 "#ps-root .ps-focus-controls{display:inline-flex;align-items:center;gap:6px}#ps-root .ps-focus-only[hidden]{display:none}#ps-root .ps-focus-toggle[aria-pressed=\"true\"]{background:#f5f7fa;color:#34516c;border-color:#ccd6e1}#ps-root .ps-focus-only[aria-pressed=\"true\"]{color:#0068d2;border-color:#9dc7f5;background:#f0f7ff}#ps-root tr[data-ps-focus-hidden=\"1\"]{display:none!important}#ps-root .ps-focus-star{float:right;display:inline-flex;align-items:center;justify-content:center;vertical-align:middle;width:20px;height:20px;margin-left:4px;padding:0;border:0;border-radius:5px;background:transparent;color:#8b96a5;font:inherit;line-height:1;flex-shrink:0}#ps-root .ps-focus-star::before{content:\"☆\";font-size:17px;line-height:1}#ps-root .ps-focus-star[data-marked=\"true\"]{color:#b77918}#ps-root .ps-focus-star[data-marked=\"true\"]::before{content:\"★\"}#ps-root button.ps-focus-star{cursor:pointer}#ps-root button.ps-focus-star:hover{background:#f3f5f8;color:#a36b11}#ps-root button.ps-focus-star:focus-visible,#ps-root .ps-focus-controls button:focus-visible{outline:2px solid #0071e3;outline-offset:2px}#ps-root table[data-ps-focus-decorated=\"1\"] td.ps-sku{text-align:left}",
 '@media(prefers-reduced-motion:reduce){#ps-projected-wac-popover{transition:none}}',
 ].join('');
 document.head.appendChild(s);
}
function navI18n(){
 if(typeof window.t!=='function'||window.__priceSystemNavTranslationSet)return;
 const old=window.t;
 window.t=function(key,fallback,vars){if(key==='nav.price_system'){const l=typeof getLang==='function'?getLang():'zh';return l==='en'?'Price System':(l==='id'?'Sistem Harga':'价格体系');}return old(key,fallback,vars);};
 window.__priceSystemNavTranslationSet=true;
}
function shell(){
 const root=document.getElementById('content-inner');if(!root)return;
 root.innerHTML='<div id="flash-container"></div><div id="ps-root"><div id="ps-main"><div class="ps-empty">'+tr('loading')+'</div></div><input id="ps-import-file" type="file" accept=".xlsx,.xls" style="display:none" onchange="psHandleImport(this)"></div>';
 if(!window.__psActionsMenuDismissBound){document.addEventListener('click',function(e){if(!e.target.closest||!e.target.closest('.ps-actions-menu-wrap'))window.psCloseActionsMenu&&window.psCloseActionsMenu();});window.__psActionsMenuDismissBound=true;}
}
async function meta(){
 const r=await Promise.all([api('/api/countries').catch(()=>[]),api('/api/skus').catch(()=>[])]);
 state.countries=(r[0]||[]).filter(c=>c.status!=='disabled');state.skus=r[1]||[];
 state.brands=Array.from(new Set(state.skus.map(s=>String(s.brand||'').trim()).filter(Boolean))).sort();
}
async function loadSchemes(preferred,preloadedSchemes){
 state.schemes=preloadedSchemes===undefined?await api('/api/price-system/schemes'):preloadedSchemes;
 if(preferred&&state.schemes.some(s=>s.id===preferred))state.schemeId=preferred;
 else if(!state.schemes.some(s=>s.id===state.schemeId))state.schemeId=state.schemes.length?state.schemes[0].id:'';
 if(state.schemeId)await loadData(state.schemeId);else{state.scheme=null;state.fields=[];state.rows=[];psSetDirtyState({});main();}
}
let psSchemeLoadSequence=0;
async function loadData(id,options){
 const sequence=++psSchemeLoadSequence;
 const root=document.getElementById('ps-main');
 const scope=psCurrentCacheScope();
 const stillCurrent=()=>sequence===psSchemeLoadSequence&&state.schemeId===id&&document.getElementById('ps-main')===root&&psCurrentCacheScope()===scope;
 options=options||{};
 const useCache=options.useCache!==false;
 cancelPendingPriceSystemFormulaPreviews();
 psEnsureCacheScope();
 state.schemeId=id||'';psSetDirtyState({});state.salesPeriodMetrics=null;state.salesPeriodAvailable=false;state._psUseCachedView=false;
 if(!id){state.scheme=null;state.fields=[];state.rows=[];main();return;}
 const entry=useCache?psGetSchemeData(id):null;
 const cached=entry&&Date.now()-entry.fetchedAt<PS_SCHEME_DATA_TTL?entry:null;
 if(cached){
  psApplySchemeData(cached.data);
  state._psUseCachedView=!!psGetSchemeView(id);
  main();
  psTouchSchemeData(id);

  psScheduleSchemePrefetch(id);
  return;
 }
 state.scheme=null;state.fields=[];state.rows=[];main();
 try{
  const data=await psFetchSchemeData(id,true);
  if(!stillCurrent())return;
  psApplySchemeData(data);main();psScheduleSchemePrefetch(id);
 }catch(e){if(stillCurrent()){err(e);main();}}
}
// A committed field definition requires an authoritative full calculation snapshot.
 // Keep the old table in place while fetching, then replace it once.
async function psRefreshSavedField(schemeId,scope){
 const root=document.getElementById('ps-main');
 if(!root||String(state.schemeId||'')!==schemeId||psCurrentCacheScope()!==scope)return false;
 const sequence=++psSchemeLoadSequence;
 const view=root.querySelector('.ps-scheme-view');
 const stillCurrent=()=>sequence===psSchemeLoadSequence&&String(state.schemeId||'')===schemeId&&document.getElementById('ps-main')===root&&psCurrentCacheScope()===scope;
 if(view)view.inert=true;
 cancelPendingPriceSystemFormulaPreviews();
 try{
  const data=await psFetchSchemeData(schemeId,true);
  if(!stillCurrent())return false;
  const oldScroller=view&&view.querySelector('.ps-table-wrap');
  const scrollTop=oldScroller?oldScroller.scrollTop:0,scrollLeft=oldScroller?oldScroller.scrollLeft:0;
  state.salesPeriodMetrics=null;state.salesPeriodAvailable=false;state._psUseCachedView=false;
  psApplySchemeData(data);
  main();
  const scroller=root.querySelector('.ps-table-wrap');
  if(scroller){scroller.scrollTop=scrollTop;scroller.scrollLeft=scrollLeft;}
  psScheduleSchemePrefetch(schemeId);
  return true;
 }catch(error){
  if(!stillCurrent())return false;
  // Never leave a stale editable table after a successful field mutation.
  state.scheme=null;state.fields=[];state.rows=[];state._psUseCachedView=false;
  main();
  const empty=root.querySelector('.ps-card .ps-empty');
  if(empty){
   empty.textContent=tr('fieldSaved')+' · '+String(error&&error.message||error);
   const retry=document.createElement('button');
   retry.className='ps-btn';retry.type='button';retry.textContent=tr('reloadFieldData');
   retry.addEventListener('click',()=>psRefreshSavedField(schemeId,scope));
   empty.appendChild(retry);
  }
  err(new Error(tr('fieldSaved')+' · '+String(error&&error.message||error)));
  return false;
 }finally{if(view)view.inert=false;}
}
async function refreshDataPreservingDirty(id){
 const dirty=state.dirty;const d=await api('/api/price-system/schemes/'+encodeURIComponent(id)+'/data');if(state.schemeId!==id)return;
 state.scheme=d.scheme;state.fields=d.fields||[];state.rows=d.rows||[];state.formulaFx=d.formula_fx||{};state.forecastStatsDays=Number(d.forecast_stats_days)||90;psSetDirtyState(dirty);main();
}
// Localize display labels only; raw country/category values remain unchanged in every API and formula.
function psCountryDisplayName(value){
 const raw=String(value||'');if(!raw)return '';
 const lang=typeof getLang==='function'?getLang():'zh';
 const key=raw.trim().toLowerCase();
 const aliases={
  '印度尼西亚':'ID','印尼':'ID','indonesia':'ID','id':'ID',
  '马来西亚':'MY','malaysia':'MY','my':'MY',
  '泰国':'TH','thailand':'TH','th':'TH',
  '新加坡':'SG','singapore':'SG','singapura':'SG','sg':'SG',
  '中国':'CN','china':'CN','cn':'CN','tiongkok':'CN'
 };
 const labels={ID:['印度尼西亚','Indonesia','Indonesia'],MY:['马来西亚','Malaysia','Malaysia'],TH:['泰国','Thailand','Thailand'],SG:['新加坡','Singapore','Singapura'],CN:['中国','China','China']};
 const code=Object.prototype.hasOwnProperty.call(aliases,key)?aliases[key]:'';
 return code?labels[code][lang==='en'?1:lang==='id'?2:0]:(typeof countryLabel==='function'?countryLabel(raw):raw);
}
function psCategoryDisplayName(value){
 const raw=String(value||'');if(!raw)return '';
 const lang=typeof getLang==='function'?getLang():'zh';
 const labels={
  '未分类':['未分类','Unclassified','Tidak Diklasifikasi'],
  '办公鼠标':['办公鼠标','Office Mouse','Mouse Kantor'],
  '办公键盘':['办公键盘','Office Keyboard','Keyboard Kantor'],
  '办公键鼠套装':['办公键鼠套装','Office Keyboard & Mouse Combo','Paket Keyboard & Mouse Kantor'],
  '办公键鼠套装组合':['办公键鼠套装组合','Office Keyboard & Mouse Combo','Paket Keyboard & Mouse Kantor'],
  '办公键鼠套装-':['办公键鼠套装','Office Keyboard & Mouse Combo','Paket Keyboard & Mouse Kantor'],
  '键鼠套装':['键鼠套装','Keyboard & Mouse Combo','Paket Keyboard & Mouse'],
  '键鼠套装组合':['键鼠套装组合','Keyboard & Mouse Combo','Paket Keyboard & Mouse'],
  '游戏键鼠套装':['游戏键鼠套装','Gaming Keyboard & Mouse Combo','Paket Keyboard & Mouse Gaming'],
  '游戏键鼠套装组合':['游戏键鼠套装组合','Gaming Keyboard & Mouse Combo','Paket Keyboard & Mouse Gaming'],
  '音箱':['音箱','Speakers','Speaker'],
  '耳机':['耳机','Headphones','Headphone'],
  '游戏鼠标':['游戏鼠标','Gaming Mouse','Mouse Gaming'],
  '游戏键盘':['游戏键盘','Gaming Keyboard','Keyboard Gaming'],
  '鼠标垫':['鼠标垫','Mouse Pad','Alas Mouse'],
  '游戏手柄':['游戏手柄','Game Controller','Kontroler Game']
 };
 return Object.prototype.hasOwnProperty.call(labels,raw)?labels[raw][lang==='en'?1:lang==='id'?2:0]:raw;
}
function schemeLabel(s){return [psCountryDisplayName(s.country),s.brand,s.sales_channel||s.platform,s.shop_name].filter(Boolean).join(' / ');}
function allowDiscardDirty(){const n=psDirtyCount();if(!n)return true;if(!confirm(tr('discardChanges')))return false;psSetDirtyState({});main();return true;}
function isMissingConfirmedWacError(error){
 const message=String(error||'');
 return /(?:未找到|缺少)有效的已确认\s*WAC|(?:最新确认|已确认)\s*WAC|latest confirmed WAC|confirmed WAC/i.test(message);
}
function formulaErrorStatusText(error){
 const message=String(error||'');
 const quoteMatch=message.match(/没有匹配到有效报价：([^；]+)/);
 if (quoteMatch) return tr('quoteMissingFieldStatus').replace('{field}',quoteMatch[1]);
 if (/没有匹配到有效报价/.test(message)) return tr('quoteMissingStatus');
 if (/来源方案中未找到该 SKU 的对应字段值/.test(message)) return tr('referenceMissingStatus');
 return '';
}
function fieldText(v,f){
 if(v==null||v==='')return '—';
 const format=String(f.display_format||'auto'),places=Math.max(0,Math.min(6,Number.isFinite(Number(f.decimal_places))?Number(f.decimal_places):2));
 const raw=Number(v);if(!Number.isFinite(raw))return '—';
 const valueType=f.field_type==='reference'?(f.reference_value_type||'reference'):f.field_type;
 const number=value=>psFormatNumber(value,places,places);
 if(format==='percent')return number(valueType==='formula'?raw*100:raw)+'%';
 if(format==='amount')return (f.unit?esc(f.unit):currency())+' '+number(raw);
 if(format==='number')return number(raw);
 const n=fmt(v);
 if(valueType==='percent')return n+'%';
 if(valueType==='amount')return (f.unit?esc(f.unit):currency())+' '+n;
 return f.unit?n+' '+esc(f.unit):n;
}
window.psOpenColumnFieldSettings=function(event){
 if(!event)return;
 const target=event.target&&event.target.closest?event.target.closest('[data-ps-field-settings]'):null;
 if(!target)return;
 if(event.type==='keydown'){
  if(event.key!=='Enter'&&event.key!==' ')return;
  event.preventDefault();
 }
 event.stopPropagation();
 const fieldId=String(target.getAttribute('data-ps-field-settings')||'').trim();
 if(!fieldId||!allowDiscardDirty())return;
 const field=state.fields.find(item=>String(item.id)===fieldId);
 if(!field)return;
 window.psOpenFieldEditor(field.id);
};
var _psTableSort=new WeakMap();
const psSortCollator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});
// Keeps previously rendered hidden columns detached but reusable, so visibility toggles
// do not regenerate every SKU row. A full local render is used only for never-rendered columns.
const psTableColumnCache=new WeakMap();
function psApplyTableColumnVisibility(root){
 const table=root&&root.querySelector?root.querySelector('.ps-table-wrap table'):null;
 const cache=table&&psTableColumnCache.get(table);
 if(!table||!cache||!table.tHead||!table.tHead.rows.length||!table.tBodies||!table.tBodies[0])return false;
 const desired=psGetVisibleSystemColumns().map(column=>String(column.key)).concat(psGetVisibleFields(state.fields).map(field=>String(field.id)));
 let current=cache.keys.slice();
 if(desired.length===current.length&&desired.every((key,index)=>key===current[index]))return true;
 const bodyRows=Array.from(table.tBodies[0].rows);
 const additions=desired.filter(key=>!current.includes(key));
 const headerRow=table.tHead.rows[0];
 // A column hidden before this table was first rendered has no detached DOM to restore.
 // Fall back once to the normal local renderer rather than constructing partial cell markup.
 for(const key of additions){
  if(!cache.headers.has(key))return false;
  for(const row of bodyRows){const cells=cache.cells.get(row);if(!cells||!cells.has(key))return false;}
 }
 // Validate all columns to remove before the first DOM write, so an unexpected stale cache
 // cannot leave the table half-mutated.
 for(let index=0;index<current.length;index++){
  if(desired.includes(current[index]))continue;
  if(!headerRow.cells[index]||bodyRows.some(row=>!row.cells[index]))return false;
 }
 const refreshSalesMetrics=additions.includes('__sales_period')||additions.includes('__sales_contribution');
 const sort=_psTableSort.get(table);
 const oldSortKey=sort&&sort.col>=0?current[sort.col]||null:null;
 if(oldSortKey&&!desired.includes(oldSortKey)){
  psApplyTableSort(table,sort.col,'none');
  const oldHeader=table.tHead.rows[0].cells[sort.col];
  const indicator=oldHeader&&oldHeader.querySelector('.ps-sort-indicator');
  if(indicator){indicator.textContent='↕';indicator.style.color='#a0a7b0';}
  if(oldHeader)oldHeader.setAttribute('aria-sort','none');
  _psTableSort.set(table,{col:-1,dir:'none'});
 }
 // Remove from right to left so the remaining cell indexes stay valid.
 for(let index=current.length-1;index>=0;index--){
  const key=current[index];
  if(desired.includes(key))continue;
  const header=headerRow.cells[index];
  if(!header)return false;
  cache.headers.set(key,header);header.remove();
  for(const row of bodyRows){
   const cell=row.cells[index];if(!cell)return false;
   let cells=cache.cells.get(row);if(!cells){cells=new Map();cache.cells.set(row,cells);}
   cells.set(key,cell);cell.remove();
  }
  current.splice(index,1);
 }
 // Restore detached columns at their correct positions, without touching other cells.
 for(let desiredIndex=0;desiredIndex<desired.length;desiredIndex++){
  const key=desired[desiredIndex];
  if(current.includes(key))continue;
  let insertAt=-1;
  for(let next=desiredIndex+1;next<desired.length;next++){
   const nextIndex=current.indexOf(desired[next]);
   if(nextIndex>=0){insertAt=nextIndex;break;}
  }
  if(insertAt<0)insertAt=current.length;
  const header=cache.headers.get(key);
  headerRow.insertBefore(header,headerRow.cells[insertAt]||null);
  for(const row of bodyRows){
   const cell=cache.cells.get(row).get(key);
   row.insertBefore(cell,row.cells[insertAt]||null);
  }
  current.splice(insertAt,0,key);
 }
 cache.keys=current;
 if(sort&&sort.dir!=='none'&&oldSortKey&&desired.includes(oldSortKey))_psTableSort.set(table,{col:desired.indexOf(oldSortKey),dir:sort.dir});
 if(psCalculationPopoverActiveCell&&!psCalculationPopoverActiveCell.isConnected)psHideCalculationPopover();
 if(psProjectedWacActiveCell&&!psProjectedWacActiveCell.isConnected)psHideProjectedWacPopover();
 psApplyFrozenColumns(root);
 if(refreshSalesMetrics)psUpdateSalesPeriodCells(root,state.salesPeriodMetrics,state.salesPeriodAvailable);
 if(typeof psWorkspaceGroupingMode==='function'&&table.dataset){
  if((table.dataset.psWorkspaceGrouping||'none')!==psWorkspaceGroupingMode(state.scheme,table))psApplyWorkspaceGrouping(root);
  psWorkspaceRefreshControls();
 }
 if(typeof psUpdateWorkspaceGroupHeading==='function'&&table.dataset&&table.dataset.psWorkspaceGrouping&&table.dataset.psWorkspaceGrouping!=='none')bodyRows.forEach(psUpdateWorkspaceGroupHeading);
 if(typeof psFocusSync==='function'&&psFocusSync(table))psApplyFrozenColumns(root);
 if(typeof psCompareSync==='function')psCompareSync(table);
 return true;
}
function psSortValueAttr(value){return ' data-sort-value="'+esc(value==null?'':value)+'"';}
function psWorkspaceRefreshControls(){
 const select=document.querySelector('#ps-root .ps-workspace-group-select');
 if(!select)return;
 const wrap=document.createElement('div');
 wrap.innerHTML=psWorkspaceGroupingControl(state.scheme,document.querySelector('#ps-root .ps-table-wrap table'));
 const parent=select.parentNode,nextSelect=wrap.querySelector('select');
 if(!nextSelect)return;
 // Keep the live select and its keyboard focus; only replace the options if availability changed.
 if(select.innerHTML!==nextSelect.innerHTML)select.innerHTML=nextSelect.innerHTML;
 select.value=nextSelect.value;
 const nextButtons=Array.from(wrap.querySelectorAll('button'));
 const currentButtons=Array.from(parent.querySelectorAll('.ps-band-settings,.ps-band-refresh'));
 if(currentButtons.length===nextButtons.length&&currentButtons.every((button,i)=>button.outerHTML===nextButtons[i].outerHTML))return;
 currentButtons.forEach(el=>el.remove());
 let anchor=select.nextSibling;
 nextButtons.forEach(node=>parent.insertBefore(node,anchor));
}
window.psToggleFocusMode=psToggleFocusMode;
window.psToggleFocusOnly=psToggleFocusOnly;
window.psToggleSkuCompare=psToggleSkuCompare;
window.psOpenSkuCompare=psOpenSkuCompare;
window.psSetWorkspaceGrouping=function(value){
 if(!state.schemeId)return;
 if((value==='band'||psWorkspaceGroupingPreference(state.scheme)==='band')&&psWorkspaceBandBusy()){
  err(psDirtyCount()?psWorkspaceGroupingText()[9]:tr('loading'));psWorkspaceRefreshControls();return;
 }
 const mode=value==='band'&&psWorkspaceBandAllowed()?'band':value==='category'?'category':'none';
 psRememberWorkspaceGrouping(state.scheme,mode);
 psApplyWorkspaceGrouping(document.getElementById('ps-root'));
 psWorkspaceRefreshControls();
};
window.psRefreshWorkspaceBands=function(){
 if(psWorkspaceBandBusy()){err(psDirtyCount()?psWorkspaceGroupingText()[9]:tr('loading'));return;}
 psApplyWorkspaceGrouping(document.getElementById('ps-root'));
 psWorkspaceRefreshControls();
};
window.psOpenWorkspaceBands=function(){
 if(!psWorkspaceBandAllowed())return;
 if(psWorkspaceBandBusy()){err(psDirtyCount()?psWorkspaceGroupingText()[9]:tr('loading'));return;}
 const labels=psWorkspaceGroupingText(),settings=psWorkspaceBandSettings(state.scheme);
 const categories=Array.from(new Set(state.rows.map(r=>String(r.category||'').trim()||'未分类'))).sort(psSortCollator.compare);
 const categoryRows=categories.map(category=>{
  const values=Object.prototype.hasOwnProperty.call(settings,category)&&Array.isArray(settings[category])?settings[category].join(' '):'';
  const count=state.rows.filter(r=>(String(r.category||'').trim()||'未分类')===category).length;
  const lang=typeof getLang==='function'?getLang():'zh';
  const suggestLabel=lang==='id'?'Sarankan':lang==='en'?'Suggest':'智能推荐';
  return '<div class="ps-band-config-row"><span>'+esc(psCategoryDisplayName(category))+' <small style="color:#86868b;font-weight:400">'+count+' SKU</small></span><span style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><input type="text" data-ps-band-category="'+esc(category)+'" value="'+esc(values)+'" placeholder="100000 200000 350000" aria-label="'+esc(psCategoryDisplayName(category))+'" style="flex:1;min-width:0"><button type="button" class="ps-btn" data-ps-band-suggest="'+esc(category)+'" title="'+esc(suggestLabel)+'" style="white-space:nowrap">'+esc(suggestLabel)+'</button><small data-ps-band-feedback="'+esc(category)+'" role="status" aria-live="polite" style="display:none;flex-basis:100%;color:#667085"></small></span></div>';
 }).join('');
 const body='<div class="ps-band-config"><p>'+esc(labels[5])+' ('+esc(state.scheme.currency)+')</p>'+categoryRows+'<p>'+esc(labels[11])+'</p><div role="alert" id="ps-band-config-error" style="color:#b42318"></div></div>';
 const key=psWorkspaceBandKey(state.scheme);
 openModal(labels[4],body,'<button class="btn btn-secondary" onclick="closeModal()">'+tr('cancel')+'</button><button id="ps-band-config-save" class="btn btn-primary">'+tr('save')+'</button>');
 document.querySelectorAll('.ps-band-config [data-ps-band-suggest]').forEach(control=>{
  control.addEventListener('click',event=>{
   event.preventDefault();
   const category=control.dataset.psBandSuggest;
   const input=Array.from(document.querySelectorAll('.ps-band-config [data-ps-band-category]')).find(el=>el.dataset.psBandCategory===category);
   const engine=window.PSPriceBands;
   const feedback=Array.from(document.querySelectorAll('.ps-band-config [data-ps-band-feedback]')).find(el=>el.dataset.psBandFeedback===category);
   const lang=typeof getLang==='function'?getLang():'zh';
   const messages=lang==='id'?['Harga SRP belum cukup beragam untuk membuat rekomendasi.','Rekomendasi sama dengan batas saat ini.','Batas rekomendasi terisi. Tinjau lalu simpan.','Simpan atau batalkan perubahan harga terlebih dahulu.','Fitur rekomendasi belum dimuat.']:lang==='en'?['Not enough distinct priced SRPs to suggest boundaries.','Suggested boundaries match the current values.','Suggested boundaries filled in. Review and save.','Save or discard price edits first.','Recommendation engine did not load.']:['有效 SRP 价位不足，无法生成可靠分界线。','推荐结果与当前分界线相同。','已填入建议分界线，请确认后保存。','请先保存或撤销价格修改。','推荐模块未加载，请刷新页面。'];
   const show=message=>{if(feedback){feedback.textContent=message;feedback.style.display='block';}};
   if(key!==psWorkspaceBandKey(state.scheme)||psWorkspaceBandBusy()){show(messages[3]);return;}
   if(!input||!engine){show(messages[4]);return;}
   const recommendation=engine.recommendCategoryPriceBands(state.rows.map(r=>({...r,category:String(r.category||'').trim()||'未分类'})),category);
   if(!recommendation.boundaries.length){show(messages[0]);return;}
   const suggested=recommendation.boundaries.join(' ');
   const same=psParseWorkspaceBandThresholds(input.value);
   if(same&&same.join(' ')===suggested){show(messages[1]);return;}
   input.value=suggested;
   show(messages[2]);
   input.focus();
  });
 });
 const button=document.getElementById('ps-band-config-save');
 if(button)button.onclick=()=>{
  if(key!==psWorkspaceBandKey(state.scheme)||psDirtyCount()){err(labels[9]);return;}
  if(psWorkspaceBandBusy()){err(tr('loading'));return;}
  const next=Object.create(null);
  const inputs=document.querySelectorAll('.ps-band-config [data-ps-band-category]');
  for(const input of inputs){
   const values=psParseWorkspaceBandThresholds(input.value);
   if(values===null){document.getElementById('ps-band-config-error').textContent=labels[6];input.focus();return;}
   if(values.length)next[input.dataset.psBandCategory]=values;
  }
  try{localStorage.setItem(key,JSON.stringify(next));}catch(e){err(e);return;}
  closeModal();window.psRefreshWorkspaceBands();
 };
};
function psSortCellValue(td){
 if(!td)return null;
 // Most cells, including editable values, carry a normalized sort value. Read it first
 // to avoid running querySelector once per row during large-table sorts.
 const dataRaw=td.getAttribute&&td.getAttribute('data-sort-value');
 if(dataRaw!==null&&dataRaw!==undefined){
  const value=String(dataRaw).trim();
  if(value===''||value==='-'||value==='—')return null;
  const number=Number(value);
  return Number.isFinite(number)?number:value.toLocaleLowerCase();
 }
 const first=td.firstElementChild;
 const input=first&&first.matches&&first.matches('input.ps-input')?first:(td.querySelector&&td.querySelector('input.ps-input'));
 if(input){
  const raw=String(input.value==null?'':input.value).trim();
  if(raw===''||raw==='-'||raw==='—')return null;
  const normalized=raw.replace(/,/g,'').replace(/%$/,'').trim();
  const number=Number(normalized);
  return Number.isFinite(number)?number:null;
 }
 const raw=(td.textContent||'').trim();
 if(raw===''||raw==='-'||raw==='—'||raw==='未知')return null;
 const normalized=raw.replace(/,/g,'').replace(/%$/,'').trim();
 if(/^[-+]?\d+(?:\.\d+)?$/.test(normalized))return Number(normalized);
 const date=Date.parse(raw);
 if(/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(raw)&&!Number.isNaN(date))return date;
 return raw.toLocaleLowerCase();
}
function psCompareSortValue(a,b,dir){
 if(a==null&&b==null)return 0;
 if(a==null)return 1;
 if(b==null)return -1;
 const compare=(typeof a==='number'&&typeof b==='number')
  ?a-b
  :psSortCollator.compare(String(a),String(b));
 return dir==='desc'?-compare:compare;
}
// View-only grouping: keep the existing SKU rows and all editable cell nodes intact.
const psWorkspaceGroupingByScheme=new Map();
const psWorkspaceGroupHeadingCells=new WeakMap();
function psWorkspaceGroupingKey(scheme){
 return JSON.stringify([psCurrentCacheScope(),String(scheme&&scheme.id||''),String(scheme&&scheme.currency||'')]);
}
function psWorkspaceGroupingPreference(scheme){
 const key=psWorkspaceGroupingKey(scheme);
 if(psWorkspaceGroupingByScheme.has(key))return psWorkspaceGroupingByScheme.get(key);
 let mode='none';
 try{
  const saved=localStorage.getItem('psi.price-workspace-grouping.v1:'+key);
  if(saved==='category'||saved==='band')mode=saved;
 }catch(e){}
 psWorkspaceGroupingByScheme.set(key,mode);
 return mode;
}
function psRememberWorkspaceGrouping(scheme,mode){
 const key=psWorkspaceGroupingKey(scheme);
 const safeMode=mode==='category'||mode==='band'?mode:'none';
 psWorkspaceGroupingByScheme.set(key,safeMode);
 try{localStorage.setItem('psi.price-workspace-grouping.v1:'+key,safeMode);}catch(e){}
}
function psWorkspaceBandKey(scheme){
 return 'psi.price-workspace-bands.v1:'+psWorkspaceGroupingKey(scheme);
}
function psWorkspaceBandSettings(scheme){
 try{
  const raw=JSON.parse(localStorage.getItem(psWorkspaceBandKey(scheme))||'{}');
  return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
 }catch(e){return {};}
}
function psParseWorkspaceBandThresholds(value){
 const raw=String(value||'').trim();
 if(!raw)return [];
 const parts=raw.split(/[;；\s]+/);
 const amounts=parts.map(part=>/^\d+(?:\.\d+)?$/.test(part)?Number(part):NaN);
 if(amounts.length>12||amounts.some((n,i)=>!Number.isFinite(n)||n<=0||n>Number.MAX_SAFE_INTEGER||(i>0&&n<=amounts[i-1])))return null;
 return amounts;
}
function psWorkspaceBandForPrice(raw,thresholds){
 if(raw==null||String(raw).trim()===''||!Number.isFinite(Number(raw))||Number(raw)<=0)return {rank:1000,lower:null,upper:null};
 if(!Array.isArray(thresholds)||!thresholds.length)return {rank:999,lower:null,upper:null};
 const price=Number(raw),index=thresholds.findIndex(n=>price<n);
 const rank=index<0?thresholds.length:index;
 return {rank,lower:rank===0?null:thresholds[rank-1],upper:rank===thresholds.length?null:thresholds[rank]};
}
function psWorkspaceBandAllowed(){
 const srp=psGetVisibleFields(state.fields).find(f=>f.field_key==='srp');
 return !!(srp&&state.scheme&&state.scheme.currency&&srp.field_type!=='reference'&&srp.display_format!=='percent'&&srp.display_format!=='number'&&srp.field_type!=='percent');
}
function psWorkspaceBandLabel(band,labels){
 if(band.rank===1000)return labels[7];
 if(band.rank===999)return labels[8];
 const n=value=>psFormatNumber(value,0,6);
 return band.lower===null?'＜ '+n(band.upper):band.upper===null?'≥ '+n(band.lower):n(band.lower)+' – ＜ '+n(band.upper);
}
function psWorkspaceGroupingText(){
 const lang=typeof getLang==='function'?getLang():'zh';
 return ({zh:['分组','不分组','按品类','品类 → 价位段','设置价位段','输入递增的分界价格，使用空格或分号分隔；留空取消该品类的价位段。','请输入最多12个严格递增的正数（不带千分位）。','未定价','未设置价位段','请先保存或撤销价格修改，再调整价位段。','按已保存价格重新分组','设置仅保存在此浏览器，不影响业务价格。'],en:['Group by','None','Category','Category → Price band','Price band settings','Enter ascending boundaries separated by spaces or semicolons. Leave blank to remove bands for this category.','Enter up to 12 strictly increasing positive numbers without thousands separators.','Unpriced','No bands configured','Save or discard your price edits before changing bands.','Regroup by saved prices','Settings are stored in this browser only; business prices are unchanged.'],id:['Kelompokkan','Tanpa kelompok','Kategori','Kategori → Rentang harga','Pengaturan rentang harga','Masukkan batas harga berurutan, dipisahkan spasi atau titik koma. Kosongkan untuk menghapus rentang kategori.','Masukkan maksimal 12 angka positif berurutan tanpa pemisah ribuan.','Belum diberi harga','Rentang belum diatur','Simpan atau batalkan perubahan harga sebelum mengubah rentang.','Kelompokkan ulang berdasarkan harga tersimpan','Pengaturan tersimpan di browser ini saja; harga bisnis tidak berubah.']})[lang]||['Group by','None','Category','Category → Price band','Price band settings','Enter ascending boundaries separated by spaces or semicolons. Leave blank to remove bands for this category.','Enter up to 12 strictly increasing positive numbers without thousands separators.','Unpriced','No bands configured','Save or discard your price edits before changing bands.','Regroup by saved prices','Settings are stored in this browser only; business prices are unchanged.'];
}
function psWorkspaceBandBusy(){
 return !!(psDirtyCount()||state.saveSaving||(typeof psFormulaPreviewSequences!=='undefined'&&psFormulaPreviewSequences.size));
}
function psWorkspaceGroupingMode(scheme,table){
 const preference=psWorkspaceGroupingPreference(scheme);
 if(preference!=='band')return preference;
 if(!psWorkspaceBandAllowed())return 'category';
 if(psWorkspaceBandBusy()&&(!table||table.dataset.psWorkspaceGrouping!=='band'))return 'category';
 return 'band';
}
function psWorkspaceGroupingControl(scheme,table){
 if(!scheme||!state.rows.length)return '';
 const labels=psWorkspaceGroupingText(),allowed=psWorkspaceBandAllowed();
 const preference=psWorkspaceGroupingPreference(scheme),mode=psWorkspaceGroupingMode(scheme,table);
 return '<select class="ps-workspace-group-select" aria-label="'+esc(labels[0])+'" title="'+esc(labels[0])+'" onchange="psSetWorkspaceGrouping(this.value)"><option value="none" '+(mode==='none'?'selected':'')+'>'+esc(labels[1])+'</option><option value="category" '+(mode==='category'?'selected':'')+'>'+esc(labels[2])+'</option>'+(allowed?'<option value="band" '+(mode==='band'?'selected':'')+'>'+esc(labels[3])+'</option>':'')+'</select>'+(allowed&&preference==='band'?'<button type="button" class="ps-btn ps-band-settings" onclick="psOpenWorkspaceBands()" title="'+esc(labels[4])+'">'+esc(labels[4])+'</button><button type="button" class="ps-btn ps-band-refresh" onclick="psRefreshWorkspaceBands()" title="'+esc(labels[10])+'" aria-label="'+esc(labels[10])+'">↻</button>':'');
}
function psApplyWorkspaceGrouping(root){
 const table=root&&root.querySelector('.ps-table-wrap table');
 if(!table)return;
 const mode=psWorkspaceGroupingMode(state.scheme,table);
 // Keep existing band membership until edits and recalculation have finished.
 if(mode==='band'&&psWorkspaceBandBusy())return;
 if(mode==='band'){
  const settings=psWorkspaceBandSettings(state.scheme),labels=psWorkspaceGroupingText(),bySku=new Map(state.rows.map(r=>[String(r.sku_code),r]));
  table.querySelectorAll('tbody tr[data-sku]').forEach(tr=>{
   const r=bySku.get(String(tr.dataset.sku)),category=tr.dataset.psCategory||'未分类';
   // The caller only refreshes band membership with no unsaved changes.
   const thresholds=Object.prototype.hasOwnProperty.call(settings,category)&&Array.isArray(settings[category])?psParseWorkspaceBandThresholds(settings[category].join(' ')):null;
   const band=psWorkspaceBandForPrice(r&&r.srp,thresholds);
   tr.dataset.psBandRank=String(band.rank);
   tr.dataset.psBandLabel=psWorkspaceBandLabel(band,labels);
  });
 }
 if((table.dataset.psWorkspaceGrouping||'none')===mode&&mode!=='band')return;
 table.dataset.psWorkspaceGrouping=mode;
 const sort=_psTableSort.get(table)||{col:-1,dir:'none'};
 psApplyTableSort(table,sort.col,sort.dir);
}
// Personal focus markers are local view preferences, not shared merchandise classifications.
const psFocusMarksByScope=new Map();
const psFocusTableEntries=new WeakMap();
let psFocusSession={key:'',active:false,only:false,marks:new Set()};
function psFocusLabels(){
 const lang=typeof getLang==='function'?getLang():'zh';
 return ({zh:['我的重点','退出重点','仅看重点','个人标记，仅保存在此浏览器，不改变团队主推状态或业务数据。','仅筛选当前视图，不改变导出范围。','重点 SKU','请先保存或撤销未保存的修改。','请先显示 SKU 列。','浏览器存储不可用，标记仅在本次会话有效。'],en:['My focus','Exit focus','Focused only','Personal markers, stored in this browser only; shared product status and business data are unchanged.','Filters this view only; export scope is unchanged.','Focus SKU','Save or discard unsaved edits first.','Show the SKU column first.','Browser storage is unavailable; markers are kept for this session only.'],id:['Fokus saya','Keluar dari fokus','Hanya fokus','Penanda pribadi tersimpan di browser ini saja; status produk tim dan data bisnis tidak berubah.','Hanya menyaring tampilan ini; cakupan ekspor tidak berubah.','SKU fokus','Simpan atau batalkan perubahan terlebih dahulu.','Tampilkan kolom SKU terlebih dahulu.','Penyimpanan browser tidak tersedia; penanda hanya berlaku dalam sesi ini.']})[lang]||['My focus','Exit focus','Focused only','Personal markers, stored in this browser only; shared product status and business data are unchanged.','Filters this view only; export scope is unchanged.','Focus SKU','Save or discard unsaved edits first.','Show the SKU column first.','Browser storage is unavailable; markers are kept for this session only.'];
}
function psFocusStorageKey(scheme){return 'psi.price-workspace-focus.v1:'+psWorkspaceGroupingKey(scheme);}
function psFocusGetSession(scheme){
 const key=scheme?psFocusStorageKey(scheme):'';
 if(psFocusSession.key===key)return psFocusSession;
 let marks=psFocusMarksByScope.get(key);
 if(!marks){
  marks=new Set();
  if(key)try{const saved=JSON.parse(localStorage.getItem(key)||'[]');if(Array.isArray(saved))for(const sku of saved)if(typeof sku==='string'&&sku)marks.add(sku);}catch(e){}
  psFocusMarksByScope.set(key,marks);
 }
 psFocusSession={key,active:false,only:false,marks};
 return psFocusSession;
}
function psFocusSave(session){
 if(!session.key)return false;
 try{localStorage.setItem(session.key,JSON.stringify(Array.from(session.marks)));return true;}catch(e){return false;}
}
function psFocusRowHidden(row){return !!(row&&row.dataset&&row.dataset.psFocusHidden==='1');}
function psFocusToolbarHtml(scheme){
 if(!scheme||!state.rows.length)return '';
 const labels=psFocusLabels();
 return '<span class="ps-focus-controls"><button type="button" class="ps-btn ps-focus-toggle" onclick="psToggleFocusMode()" title="'+esc(labels[3])+'">'+esc(labels[0])+'</button><button type="button" class="ps-btn ps-focus-only" onclick="psToggleFocusOnly()" title="'+esc(labels[4])+'" hidden disabled>'+esc(labels[2])+'</button></span>';
}
function psFocusUpdateControls(session,available,count){
 const root=document.getElementById('ps-root');if(!root)return;
 const labels=psFocusLabels(),toggle=root.querySelector('.ps-focus-toggle'),only=root.querySelector('.ps-focus-only');
 if(toggle){const text=(session.active?labels[1]:labels[0])+(!session.active&&count?' ('+count+')':'');if(toggle.textContent!==text)toggle.textContent=text;toggle.disabled=!available;toggle.title=available?labels[3]:labels[7];toggle.setAttribute('aria-pressed',String(session.active));}
 if(only){const text=labels[2]+' ('+count+')';if(only.textContent!==text)only.textContent=text;only.hidden=!session.active;only.disabled=!count;only.setAttribute('aria-pressed',String(session.only));}
}
function psFocusRemoveMarker(entry){
 if(!entry.marker)return false;entry.marker.remove();entry.marker=null;return true;
}
function psFocusClearTable(table){
 const cached=psFocusTableEntries.get(table);let changed=false,layoutChanged=false;
 if(cached){
  for(const entry of cached.entries.values()){
   if(psFocusRemoveMarker(entry))layoutChanged=true;
   if(psFocusRowHidden(entry.row)){delete entry.row.dataset.psFocusHidden;changed=true;}
  }
  psFocusTableEntries.delete(table);
 }
 if(table.dataset){delete table.dataset.psFocusVisibleCount;delete table.dataset.psFocusDecorated;}
 if(changed)psUpdateWorkspaceGroupHeadings(Array.from(table.tBodies[0].rows),table.dataset.psWorkspaceGrouping);
 return changed||layoutChanged;
}
function psFocusUpdateMarker(entry,session,table,labels){
 const marked=session.marks.has(entry.sku),interactive=session.active;
 if(!interactive&&!marked)return psFocusRemoveMarker(entry);
 let layoutChanged=false;
 const tag=interactive?'BUTTON':'SPAN';
 if(entry.marker&&entry.marker.tagName!==tag)layoutChanged=psFocusRemoveMarker(entry);
 if(!entry.marker){
  const node=document.createElement(interactive?'button':'span');
  node.className='ps-focus-star';
  node.setAttribute('aria-label',labels[5]+' '+entry.sku);
  node.title=labels[5]+' · '+labels[3];
  if(interactive){node.type='button';node.addEventListener('click',()=>psToggleFocusSku(table,entry.sku,session.key));}
  else node.setAttribute('role','img');
  entry.cell.appendChild(node);entry.marker=node;layoutChanged=true;
 }
 const value=String(marked);
 if(entry.marker.getAttribute('data-marked')!==value)entry.marker.setAttribute('data-marked',value);
 if(interactive&&entry.marker.getAttribute('aria-pressed')!==value)entry.marker.setAttribute('aria-pressed',value);
 return layoutChanged;
}
function psFocusSync(table){
 const root=document.getElementById('ps-root');
 if(!root||!table||!table.tBodies||!table.tBodies[0])return false;
 const session=psFocusGetSession(state.scheme),columnCache=psTableColumnCache.get(table),skuIndex=columnCache?columnCache.keys.indexOf('__sku'):-1;
 const rows=table.tBodies[0].rows,available=!!(state.scheme&&rows.length&&skuIndex>=0);
 let changed=false,layoutChanged=false,cached=psFocusTableEntries.get(table);
 if(!available){session.active=false;session.only=false;changed=psFocusClearTable(table);psFocusUpdateControls(session,false,0);return changed;}
 if(!session.active&&!session.marks.size){changed=psFocusClearTable(table);psFocusUpdateControls(session,true,0);return changed;}
 if(!cached||cached.skuIndex!==skuIndex||cached.rowCount!==rows.length||cached.key!==session.key){
  if(cached)changed=psFocusClearTable(table);
  const entries=new Map();
  for(const row of rows){const sku=String(row.dataset.sku||''),cell=row.cells[skuIndex];if(sku&&cell)entries.set(sku,{sku,row,cell,marker:null});}
  cached={key:session.key,skuIndex,rowCount:rows.length,entries};psFocusTableEntries.set(table,cached);
 }
 let count=0;for(const sku of cached.entries.keys())if(session.marks.has(sku))count++;
 if(!count)session.only=false;
 if(session.active||count)table.dataset.psFocusDecorated='1';else delete table.dataset.psFocusDecorated;
 if(session.only)table.dataset.psFocusVisibleCount=String(count);else delete table.dataset.psFocusVisibleCount;
 const labels=psFocusLabels();
 for(const entry of cached.entries.values()){
  if(psFocusUpdateMarker(entry,session,table,labels))layoutChanged=true;
  const hidden=session.only&&!session.marks.has(entry.sku);
  if(hidden!==psFocusRowHidden(entry.row)){if(hidden)entry.row.dataset.psFocusHidden='1';else delete entry.row.dataset.psFocusHidden;changed=true;}
 }
 if(changed)psUpdateWorkspaceGroupHeadings(Array.from(rows),table.dataset.psWorkspaceGrouping);
 psFocusUpdateControls(session,true,count);
 return changed||layoutChanged;
}
function psFocusRefresh(table){if(psFocusSync(table)){psApplyFrozenColumns(document.getElementById('ps-root'));psCompareSync(table);}}
function psFocusCurrentTable(){return document.querySelector('#ps-root .ps-table-wrap table');}
function psToggleFocusMode(){
 const table=psFocusCurrentTable(),cache=table&&psTableColumnCache.get(table);
 if(!cache||!cache.keys.includes('__sku'))return;
 const session=psFocusGetSession(state.scheme);
 session.active=!session.active;if(!session.active)session.only=false;
 psFocusRefresh(table);
}
function psToggleFocusOnly(){
 const table=psFocusCurrentTable(),session=psFocusGetSession(state.scheme);
 if(!table||!session.active||!session.marks.size)return;
 if(!session.only&&(psDirtyCount()||state.saveSaving)){err(psFocusLabels()[6]);return;}
 session.only=!session.only;
 psFocusRefresh(table);
}
function psToggleFocusSku(table,sku,key){
 const session=psFocusGetSession(state.scheme),cached=psFocusTableEntries.get(table),entry=cached&&cached.entries.get(sku);
 if(!session.active||session.key!==key||!table.isConnected||table!==psFocusCurrentTable()||!entry)return;
 const marked=session.marks.has(sku);
 if(marked&&session.only&&(psDirtyCount()||state.saveSaving)){err(psFocusLabels()[6]);return;}
 if(marked)session.marks.delete(sku);else session.marks.add(sku);
 if(!psFocusSave(session)&&typeof showToast==='function')showToast(psFocusLabels()[8],'warning');
 const focused=document.activeElement===entry.marker;
 psFocusRefresh(table);
 if(focused&&psFocusRowHidden(entry.row)){
  const next=table.querySelector('tr:not([data-ps-focus-hidden]) button.ps-focus-star')||document.querySelector('#ps-root .ps-focus-toggle');
  if(next)next.focus({preventScroll:true});
 }
}
// Optional, read-only SKU comparison. Selection is scoped to the active workspace.
const PS_COMPARE_MAX=4;
let psCompareSession={key:'',active:false,selected:new Set()};
const psCompareInputs=new WeakMap();
function psCompareLabels(){
 const lang=typeof getLang==='function'?getLang():'zh';
 return ({zh:['对比 SKU','退出选择','对比','选择 2–4 个 SKU','SKU 对比','仅显示差异','字段','所有可见字段的显示值均相同。','当前方案的可见字段；仅比较显示值。','选择','请先显示 SKU 列。','请先保存或撤销价格修改，再进行对比。'],en:['Compare SKUs','Exit selection','Compare','Select 2–4 SKUs','SKU comparison','Differences only','Field','All visible fields show the same values.','Visible fields in this scheme; compares displayed values only.','Select','Show the SKU column first.','Save or discard price edits before comparing.'],id:['Bandingkan SKU','Keluar dari pilihan','Bandingkan','Pilih 2–4 SKU','Perbandingan SKU','Hanya perbedaan','Kolom','Semua kolom terlihat memiliki nilai tampilan yang sama.','Kolom yang terlihat dalam skema ini; hanya membandingkan nilai tampilan.','Pilih','Tampilkan kolom SKU terlebih dahulu.','Simpan atau batalkan perubahan harga sebelum membandingkan.']})[lang]||['Compare SKUs','Exit selection','Compare','Select 2–4 SKUs','SKU comparison','Differences only','Field','All visible fields show the same values.','Visible fields in this scheme; compares displayed values only.','Select','Show the SKU column first.','Save or discard price edits before comparing.'];
}
function psCompareGetSession(scheme){
 const key=scheme?psWorkspaceGroupingKey(scheme):'';
 if(psCompareSession.key!==key)psCompareSession={key,active:false,selected:new Set()};
 return psCompareSession;
}
function psCompareAvailable(table){
 const cache=table&&psTableColumnCache.get(table);
 const count=table&&table.dataset&&table.dataset.psFocusVisibleCount!=null?Number(table.dataset.psFocusVisibleCount):state.rows.length;
 return !!(state.scheme&&count>=2&&cache&&cache.keys.includes('__sku'));
}
function psCompareToolbarHtml(scheme){
 if(!scheme||state.rows.length<2)return '';
 const labels=psCompareLabels();
 return '<span class="ps-compare-controls"><button type="button" class="ps-btn ps-compare-toggle" onclick="psToggleSkuCompare()">'+esc(labels[0])+'</button><button type="button" class="ps-btn ps-compare-open" onclick="psOpenSkuCompare()" hidden disabled>'+esc(labels[2])+'</button></span>';
}
function psCompareUpdateControls(session,available,table){
 const labels=psCompareLabels(),root=document.getElementById('ps-root');
 if(!root)return;
 const toggle=root.querySelector('.ps-compare-toggle'),open=root.querySelector('.ps-compare-open');
 if(toggle){toggle.disabled=!available;toggle.title=available?(session.active?labels[1]:labels[3]):labels[10];const text=session.active?labels[1]:labels[0];if(toggle.textContent!==text)toggle.textContent=text;toggle.setAttribute('aria-pressed',String(session.active));}
 if(open){open.hidden=!session.active;open.disabled=session.selected.size<2;open.title=labels[3];const text=labels[2]+' ('+session.selected.size+'/'+PS_COMPARE_MAX+')';if(open.textContent!==text)open.textContent=text;}
 const inputs=table&&psCompareInputs.get(table);
 if(inputs)for(const [sku,input] of inputs){
  const selected=session.selected.has(sku),disabled=!selected&&session.selected.size>=PS_COMPARE_MAX;
  if(input.checked!==selected)input.checked=selected;
  if(input.disabled!==disabled)input.disabled=disabled;
 }
}
function psCompareClearTable(table){
 const inputs=table&&psCompareInputs.get(table);
 if(inputs){inputs.forEach(input=>input.remove());psCompareInputs.delete(table);}
}
function psCompareSync(table){
 const root=document.getElementById('ps-root');
 if(!root||!table)return;
 const dialog=root.querySelector('.ps-compare-dialog');if(dialog&&dialog.open)dialog.close();
 const session=psCompareGetSession(state.scheme),available=psCompareAvailable(table);
 if(!available){session.active=false;session.selected.clear();}
 if(!session.active){psCompareClearTable(table);psCompareUpdateControls(session,available,table);return;}
 let inputs=psCompareInputs.get(table);
 if(!inputs){
  inputs=new Map();psCompareInputs.set(table,inputs);
  const labels=psCompareLabels();
  for(const row of table.tBodies[0].rows){
   const sku=String(row.dataset.sku||''),cell=row.querySelector('td.ps-sku');
   if(!sku||!cell)continue;
   const input=document.createElement('input');
   input.type='checkbox';input.className='ps-compare-choice';input.setAttribute('aria-label',labels[9]+' '+sku);
   input.addEventListener('change',()=>{
    const current=psCompareGetSession(state.scheme);
    if(!current.active||current!==session||!table.isConnected||psFocusRowHidden(row)||!psCompareAvailable(table)){input.checked=false;return;}
    if(input.checked&&current.selected.size<PS_COMPARE_MAX)current.selected.add(sku);
    else if(!input.checked)current.selected.delete(sku);
    psCompareUpdateControls(current,true,table);
   });
   cell.prepend(input);inputs.set(sku,input);
  }
 }
 for(const sku of session.selected)if(!inputs.has(sku)||psFocusRowHidden(inputs.get(sku).closest('tr')))session.selected.delete(sku);
 psCompareUpdateControls(session,available,table);
}
function psToggleSkuCompare(){
 const table=document.querySelector('#ps-root .ps-table-wrap table');
 if(!psCompareAvailable(table))return;
 const session=psCompareGetSession(state.scheme);
 session.active=!session.active;session.selected.clear();
 psCompareSync(table);
}
function psCompareText(value){return String(value==null?'':value).replace(/\s+/g,' ').trim();}
function psCompareNodeText(node){
 if(!node)return '';
 return Array.from(node.childNodes||[]).filter(child=>!(child.classList&&child.classList.contains('ps-sort-indicator'))).map(child=>psCompareText(child.textContent)).filter(Boolean).join(' ');
}
function psCompareCellDisplay(cell){
 if(!cell)return {value:'—',detail:''};
 const input=cell.querySelector('input.ps-input');
 if(input){const value=psCompareText(input.value),unit=cell.querySelector('.ps-unit');return {value:value?[value,psCompareText(unit&&unit.textContent)].filter(Boolean).join(' '):'—',detail:''};}
 const primary=cell.querySelector('.ps-landing-value,.ps-sales-period-current'),meta=cell.querySelector('.ps-stock-meta,.ps-landing-meta');
 const nodes=Array.from(cell.childNodes||[]);
 const join=items=>items.map(child=>psCompareNodeText(child)||psCompareText(child.textContent)).filter(Boolean).join(' ');
 if(primary)return {value:psCompareText(primary.textContent)||'—',detail:join(nodes.filter(child=>child!==primary))};
 if(meta)return {value:join(nodes.filter(child=>child!==meta))||'—',detail:psCompareText(meta.textContent)};
 return {value:psCompareNodeText(cell)||'—',detail:''};
}
function psCompareHeaderText(cell){
 const periodTitle=cell.querySelector('.ps-sales-period-title'),periodRange=cell.querySelector('.ps-sales-period-range');
 if(periodTitle)return [psCompareText(periodTitle.textContent),psCompareText(periodRange&&periodRange.textContent)].filter(Boolean).join(' · ');
 return psCompareNodeText(cell);
}
function psCompareSnapshot(table,session){
 const cache=psTableColumnCache.get(table),inputs=psCompareInputs.get(table);
 if(!cache||!inputs||!table.tHead||!table.tHead.rows.length)return null;
 const headers=Array.from(table.tHead.rows[0].cells);
 const skus=Array.from(session.selected);
 if(skus.length<2||skus.length>PS_COMPARE_MAX||headers.length!==cache.keys.length)return null;
 const rows=skus.map(sku=>inputs.get(sku)?.closest('tr'));
 if(rows.some((row,i)=>!row||psFocusRowHidden(row)||row.dataset.sku!==skus[i]||row.cells.length!==headers.length))return null;
 const metrics=[];
 for(let i=0;i<headers.length;i++){
  if(cache.keys[i]==='__sku')continue;
  const label=psCompareHeaderText(headers[i]);
  if(!label)continue;
  const display=rows.map(row=>psCompareCellDisplay(row.cells[i])),values=display.map(item=>item.value),details=display.map(item=>item.detail);
  metrics.push({label,values,details,equal:values.every((value,index)=>value===values[0]&&details[index]===details[0])});
 }
 return {skus,metrics};
}
function psCompareMatrixHtml(snapshot){
 const labels=psCompareLabels();
 return '<div class="ps-compare-scroll" tabindex="0"><table class="ps-compare-matrix"><thead><tr><th scope="col">'+esc(labels[6])+'</th>'+snapshot.skus.map(sku=>'<th scope="col">'+esc(sku)+'</th>').join('')+'</tr></thead><tbody>'+snapshot.metrics.map(metric=>'<tr data-ps-compare-equal="'+(metric.equal?'1':'0')+'"><th scope="row">'+esc(metric.label)+'</th>'+metric.values.map((value,index)=>'<td><div class="ps-compare-value">'+esc(value)+'</div>'+((metric.details||[])[index]?'<div class="ps-compare-detail">'+esc(metric.details[index])+'</div>':'')+'</td>').join('')+'</tr>').join('')+'</tbody></table><div class="ps-compare-empty" hidden>'+esc(labels[7])+'</div></div>';
}
function psOpenSkuCompare(){
 const root=document.getElementById('ps-root'),table=root&&root.querySelector('.ps-table-wrap table');
 const session=psCompareGetSession(state.scheme);
 if(!session.active||!psCompareAvailable(table))return;
 if(psWorkspaceBandBusy()){err(psDirtyCount()?psCompareLabels()[11]:tr('loading'));return;}
 const snapshot=psCompareSnapshot(table,session);
 if(!snapshot)return;
 const existing=root.querySelector('.ps-compare-dialog');if(existing)return;
 const labels=psCompareLabels(),dialog=document.createElement('dialog');
 dialog.className='ps-compare-dialog';dialog.setAttribute('aria-labelledby','ps-compare-title');
 dialog.innerHTML='<div class="ps-compare-header"><div><h2 id="ps-compare-title">'+esc(labels[4])+'</h2><div class="ps-compare-context">'+esc(schemeLabel(state.scheme))+' · '+esc(state.scheme.currency||'')+'</div></div><button type="button" class="ps-btn ps-compare-close" aria-label="'+esc(tr('close'))+'">'+esc(tr('close'))+'</button></div><div class="ps-compare-options"><span>'+esc(labels[8])+'</span><label><input type="checkbox" class="ps-compare-differences"> '+esc(labels[5])+'</label></div>'+psCompareMatrixHtml(snapshot);
 const close=dialog.querySelector('.ps-compare-close'),filter=dialog.querySelector('.ps-compare-differences'),matrix=dialog.querySelector('.ps-compare-matrix'),empty=dialog.querySelector('.ps-compare-empty');
 close.addEventListener('click',()=>dialog.close());
 filter.addEventListener('change',()=>{matrix.dataset.psDifferences=String(filter.checked);empty.hidden=!(filter.checked&&snapshot.metrics.every(metric=>metric.equal));});
 dialog.addEventListener('close',()=>{dialog.remove();const button=root.querySelector('.ps-compare-open');if(button&&button.isConnected&&!button.disabled)button.focus({preventScroll:true});},{once:true});
 root.appendChild(dialog);dialog.showModal();
}
function psUpdateWorkspaceGroupHeading(row){
 const previous=psWorkspaceGroupHeadingCells.get(row),label=row.dataset.psGroupLabel;
 const first=label&&row.cells&&row.cells[0];
 // If the visible category cell already names the category, the separator and weight suffice.
 const duplicate=first&&first.classList&&first.classList.contains('ps-category')&&label===(row.dataset.psCategoryLabel||row.dataset.psCategory||'');
 const cell=duplicate?null:first;
 if(previous&&previous!==cell&&previous.dataset)delete previous.dataset.psGroupHeading;
 if(cell&&cell.dataset){
  if(cell.dataset.psGroupHeading!==label)cell.dataset.psGroupHeading=label;
  psWorkspaceGroupHeadingCells.set(row,cell);
 }else if(previous)psWorkspaceGroupHeadingCells.delete(row);
}
// Group captions belong to the first currently visible SKU, without adding synthetic rows.
function psUpdateWorkspaceGroupHeadings(rows,mode){
 const banded=mode==='band',grouped=banded||mode==='category';
 let previousCategory=null,previousBand=null;
 for(const row of rows){
  const data=row.dataset,category=data.psCategory||'',band=data.psBandRank||'999';
  if(psFocusRowHidden(row)){
   if(data.psGroupLabel!==undefined)delete data.psGroupLabel;
   psUpdateWorkspaceGroupHeading(row);continue;
  }
  if(grouped&&(category!==previousCategory||(banded&&band!==previousBand)))data.psGroupLabel=(data.psCategoryLabel||category)+(banded?' · '+(data.psBandLabel||'—'):'');
  else if(data.psGroupLabel!==undefined)delete data.psGroupLabel;
  previousCategory=category;previousBand=band;
  psUpdateWorkspaceGroupHeading(row);
 }
}
function psApplyTableSort(table,colIndex,dir){
 if(!table||!table.tBodies||!table.tBodies[0])return;
 const tbody=table.tBodies[0];
 const rows=Array.prototype.slice.call(tbody.querySelectorAll(':scope > tr'));
 if(!rows.length)return;
 const banded=!!(table.dataset&&table.dataset.psWorkspaceGrouping==='band');
 const grouped=banded||!!(table.dataset&&table.dataset.psWorkspaceGrouping==='category');
 const decorated=rows.map(function(row,index){
  if(row.dataset.psOriginalOrder==null)row.dataset.psOriginalOrder=String(index);
  return {row,originalOrder:Number(row.dataset.psOriginalOrder),value:dir==='none'?null:psSortCellValue(row.children[colIndex])};
 });
 decorated.sort(function(a,b){
  if(grouped){
   const ca=a.row.dataset.psCategory||'',cb=b.row.dataset.psCategory||'';
   if(ca!==cb){
    if(!ca||ca==='未分类')return 1;
    if(!cb||cb==='未分类')return -1;
    const byCategory=psSortCollator.compare(ca,cb);
    if(byCategory)return byCategory;
    return ca<cb?-1:1;
   }
  }
  if(banded){
   const byBand=Number(a.row.dataset.psBandRank||999)-Number(b.row.dataset.psBandRank||999);
   if(byBand)return byBand;
  }
  if(dir==='none')return a.originalOrder-b.originalOrder;
  const compare=psCompareSortValue(a.value,b.value,dir);
  return compare||a.originalOrder-b.originalOrder;
 });
 psUpdateWorkspaceGroupHeadings(decorated.map(item=>item.row),table.dataset&&table.dataset.psWorkspaceGrouping);
 // A sort on an already ordered table needs no DOM detach/reattach.
 if(decorated.every((item,index)=>item.row===rows[index]))return;
 const fragment=document.createDocumentFragment();
 decorated.forEach(function(item){fragment.appendChild(item.row);});
 tbody.appendChild(fragment);
}
function initPriceSystemTableSort(container){
 if(!container)return;
 const table=container.querySelector('.ps-table-wrap table');
 if(!table||!table.tHead||!table.tHead.rows.length)return;
 const head=table.tHead.rows[0];
 Array.prototype.forEach.call(head.cells,function(th){
  if(th.querySelector('input,button,select')||th.classList.contains('ps-sort-ready'))return;
  th.classList.add('ps-sort-ready');
  th.style.cursor='pointer';
  th.title=th.title||tr('sortHint');
  const indicator=document.createElement('span');
  indicator.className='ps-sort-indicator';
  indicator.textContent='↕';
  indicator.style.cssText='margin-left:4px;font-size:10px;color:#a0a7b0;vertical-align:1px;user-select:none;cursor:pointer';
  indicator.title=tr('sortHint');
  const fxSub=th.querySelector('.ps-fx-unit');
  if(fxSub)th.insertBefore(indicator,fxSub);
  else th.appendChild(indicator);
  th.setAttribute('aria-sort','none');
  th.addEventListener('click',function(event){
   if(event.target.closest&&event.target.closest('input,button,select'))return;
   // Visibility changes move existing header nodes; resolve their live index on click.
   const index=th.cellIndex;
   if(index<0||head.cells[index]!==th)return;
   const state=_psTableSort.get(table)||{col:-1,dir:'none'};
   const next=(state.col!==index||state.dir==='none')?'desc':(state.dir==='desc'?'asc':'none');
   _psTableSort.set(table,{col:index,dir:next});
   Array.prototype.forEach.call(head.cells,function(header){
    const icon=header.querySelector('.ps-sort-indicator');
    if(icon)icon.textContent='↕';
    if(icon)icon.style.color='#a0a7b0';
    header.setAttribute('aria-sort','none');
   });
   indicator.textContent=next==='desc'?'▼':(next==='asc'?'▲':'↕');
   indicator.style.color=next==='none'?'#a0a7b0':'var(--primary,#1976d2)';
   th.setAttribute('aria-sort',next==='desc'?'descending':(next==='asc'?'ascending':'none'));
   psApplyTableSort(table,index,next);
  });
 });
}

function psDirtyCount(){
 return Number(state.dirtyCount)||0;
}
function psCaptureModalValues(root){
 const values=[];
 if(!root)return values;
 root.querySelectorAll('input,select,textarea').forEach(el=>{
  if(!el.id&&!el.name)return;
  values.push({id:el.id||'',name:el.name||'',type:el.type||'',value:el.type==='checkbox'||el.type==='radio'?el.checked:el.value});
 });
 return values;
}
function psRestoreModalValues(root,values){
 if(!root||!values)return;
 values.forEach(item=>{
  let el=item.id?root.querySelector('#'+item.id):null;
  if(!el&&item.name)el=root.querySelector('[name="'+String(item.name).replace(/"/g,'\\"')+'"]');
  if(!el)return;
  if(item.type==='checkbox'||item.type==='radio')el.checked=!!item.value;
  else el.value=item.value;
 });
}
window.psHasUnsavedChanges=function(){return psDirtyCount()>0;};
window.psHandleLanguageChange=function(){
 const root=document.getElementById('ps-root');
 if(!root)return false;
 const modalOverlay=document.getElementById('modal-overlay');
 const modalOpen=typeof isModalOpen==='function'?isModalOpen():!!(modalOverlay&&modalOverlay.classList.contains('show'));
 const modal=document.getElementById('modal-content');
 const values=modalOpen?psCaptureModalValues(modal):[];
 main();
 if(modalOpen&&typeof state.modalLanguageRenderer==='function'){
  try{
   state.modalLanguageRenderer();
   psRestoreModalValues(document.getElementById('modal-content'),values);
  }catch(e){if(typeof console!=='undefined'&&console.error)console.error('[price-system] modal language refresh failed',e);}
 }
 return true;
};

function main(){
 const el=document.getElementById('ps-main');if(!el)return;
 psHideProjectedWacPopover();
 if(psCalculationPopoverActiveCell)psHideCalculationPopover();
 psDestroySalesPeriodPicker();
 if(!state.schemes.length){el.innerHTML='<div class="ps-card"><div class="ps-empty"><strong>'+tr('emptyTitle')+'</strong>'+tr('emptyHint')+'<div style="margin-top:15px"><button class="ps-btn primary" onclick="psOpenSchemeModal()">＋ '+tr('newScheme')+'</button></div></div></div>';return;}
 const opts=state.schemes.map(s=>'<option value="'+esc(s.id)+'" '+(s.id===state.schemeId?'selected':'')+'>'+esc(schemeLabel(s))+'</option>').join('');
 const scheme=state.scheme;
 const visibleFields=psGetVisibleFields(state.fields);
 const visibleSystemColumns=psGetVisibleSystemColumns();
  const acts=psWorkspaceGroupingControl(scheme)+psFocusToolbarHtml(scheme)+psCompareToolbarHtml(scheme)+'<button class="ps-btn" onclick="psOpenFieldsModal()" '+(!scheme?'disabled':'')+'>'+tr('fields')+'</button><button type="button" class="ps-btn primary ps-save-action" id="ps-save-btn" onclick="psSaveChanges()" disabled>'+tr('save')+'</button><div class="ps-actions-menu-wrap"><button type="button" class="ps-btn ps-actions-toggle" aria-haspopup="true" aria-expanded="false" onclick="psToggleActionsMenu(event)">'+tr('actions')+' <span class="ps-actions-caret">⌄</span></button><div class="ps-actions-menu" id="ps-actions-menu" hidden><button type="button" onclick="psCloseActionsMenu();psOpenSchemeModal()"><span class="ps-menu-icon">＋</span>'+tr('newScheme')+'</button><div class="ps-menu-divider"></div><button type="button" onclick="psCloseActionsMenu();psOpenVersionsModal()" '+(!scheme?'disabled':'')+'><span class="ps-menu-icon">◷</span>'+tr('history')+'</button><button type="button" onclick="psCloseActionsMenu();psDeactivateScheme()" '+(!scheme?'disabled':'')+'><span class="ps-menu-icon">Ⅱ</span>'+tr('stop')+'</button><div class="ps-menu-divider"></div><button type="button" onclick="psCloseActionsMenu();psClickImport()" '+(!scheme?'disabled':'')+'><span class="ps-menu-icon">↑</span>'+tr('import')+'</button><button type="button" onclick="psCloseActionsMenu();psDownloadImportTemplate()" '+(!scheme||!state.rows.length?'disabled':'')+'><span class="ps-menu-icon">↓</span>'+tr('downloadTemplate')+'</button><button type="button" onclick="psCloseActionsMenu();psExportExcel()" '+(!scheme||!state.rows.length?'disabled':'')+'><span class="ps-menu-icon">⇩</span>'+tr('export')+'</button><div class="ps-menu-divider"></div><button type="button" class="danger" onclick="psCloseActionsMenu();psDeleteScheme()" '+(!scheme?'disabled':'')+'><span class="ps-menu-icon">×</span>'+tr('deleteScheme')+'</button></div></div>';
 let html='<div class="ps-toolbar"><div class="ps-toolbar-primary"><label>'+tr('scheme')+'</label><select class="ps-select" onchange="psSelectScheme(this.value)">'+opts+'</select><div class="ps-actions">'+acts+'</div></div>';
 if(!scheme){html+='</div><div class="ps-card"><div class="ps-empty">'+tr('loading')+'</div></div>';el.innerHTML=html;return;}
 html+='<div class="ps-meta"><span class="ps-pill">'+tr('country')+': '+esc(psCountryDisplayName(scheme.country))+'</span><span class="ps-pill">'+tr('brand')+': '+esc(scheme.brand)+'</span><span class="ps-pill">'+tr('platform')+': '+esc(scheme.sales_channel||scheme.platform)+'</span>'+(scheme.shop_name?'<span class="ps-pill">'+tr('shop')+': '+esc(scheme.shop_name)+'</span>':'')+'<span class="ps-pill">'+tr('currency')+': '+esc(scheme.currency||'')+'</span><span class="ps-pill">'+state.rows.length+' SKU</span></div>';
 const channelSchemes=state.schemes.filter(item=>String(item.country||'')===String(scheme.country||'')&&String(item.brand||'')===String(scheme.brand||''));
 const channelNames=Array.from(new Set(channelSchemes.map(item=>String(item.sales_channel||item.platform||'').trim()).filter(Boolean)));
 const channelButtons=channelNames.map(channel=>{
  const candidates=channelSchemes.filter(item=>String(item.sales_channel||item.platform||'').trim()===channel);
  const target=candidates.find(item=>String(item.shop_name||'')===String(scheme.shop_name||''))||candidates[0];
  const active=channel===String(scheme.sales_channel||scheme.platform||'');
  return '<button type="button" class="ps-channel-button '+(active?'active':'')+'" onclick="psSelectScheme(\''+esc(target.id)+'\')">'+esc(channel)+'</button>';
 }).join('');
 html+='<div class="ps-channel-switcher"><span class="ps-channel-switch-label">'+tr('switchChannel')+'：</span><div class="ps-channel-buttons">'+channelButtons+'</div><button type="button" class="ps-channel-add" onclick="psOpenChannelSchemeModal()">＋ '+tr('addChannel')+'</button></div></div>';
 const cachedView=state._psUseCachedView?psGetSchemeView(scheme.id):null;
 state._psUseCachedView=false;
 if(cachedView){
  html+='<div id="ps-scheme-view-host"></div>';
  el.innerHTML=html;
  psBindCalculationPopover();
  const host=el.querySelector('#ps-scheme-view-host');
  if(host)host.appendChild(cachedView.node);
  psTouchSchemeView(scheme.id);
  psApplyWorkspaceGrouping(cachedView.node);
  psWorkspaceRefreshControls();
  if(psFocusSync(cachedView.node.querySelector('.ps-table-wrap table')))psApplyFrozenColumns(cachedView.node);
  psCompareSync(cachedView.node.querySelector('.ps-table-wrap table'));
  const range=psGetSalesPeriodRange();
  // A fresh metric snapshot is applied synchronously by refresh; avoid painting placeholders first.
  if(!psGetCachedSalesPeriod(psSalesPeriodCacheKey(scheme.id,range)))psUpdateSalesPeriodCells(cachedView.node,null,false);
  psMountSalesPeriodPicker(cachedView.node);
  psRefreshSalesPeriodMetrics(scheme.id,range,cachedView.node);
  updateSave();return;
 }
 html+='<div id="ps-scheme-view-host"><div class="ps-scheme-view" data-scheme-id="'+esc(scheme.id)+'">';
 html+=psRuleGapNotice();
 const missingCategoryCount=state.rows.filter(r=>!String(r.category||'').trim()||String(r.category||'').trim()==='未分类').length;
 if(missingCategoryCount) html+='<div class="ps-warning">'+missingCategoryCount+tr('missingCategories')+'</div>';
 if(!state.rows.length){html+='<div class="ps-card"><div class="ps-empty"><strong>'+tr('noData')+'</strong></div></div></div></div>';el.innerHTML=html;psBindProjectedWacPopover();psBindCalculationPopover();const viewNode=el.querySelector('#ps-scheme-view-host .ps-scheme-view');psStoreSchemeView(scheme.id,viewNode);updateSave();return;}
  const head=visibleSystemColumns.map(psSystemColumnHeaderHtml).join('')+visibleFields.map(f=>{
   const fx=state.formulaFx&&state.formulaFx[f.field_key];
   const fxLabel=fx?formulaExchangeRateLabel(fx):'';
   const fxSub=fx&&fxLabel?'<span class="ps-unit ps-fx-unit" title="'+esc(fxLabel)+'" style="display:block;font-size:10px;color:#969da7;font-weight:400;line-height:1.25;margin-top:3px;max-width:180px;white-space:normal;overflow-wrap:anywhere;margin-left:auto;margin-right:auto">'+esc(fxLabel)+'</span>':'';
   const unitSub=Number(f.sync_quotation||0)===1?'<span class="ps-unit">'+tr('quoteCurrency')+'</span>':(f.display_format==='percent'?'<span class="ps-unit">%</span>':(f.field_type==='reference'&&f.reference_value_type==='percent'?'<span class="ps-unit">%</span>':((f.display_format==='amount'||(f.display_format!=='number'&&f.display_format!=='percent'&&(f.unit||f.field_type==='amount')))?'<span class="ps-unit">'+esc(f.unit||scheme.currency||'')+'</span>':'')));
   const fieldSettingsTitle=tr('edit')+' · '+f.field_name;
   const fieldHeader='<span class="ps-column-field-settings" role="button" tabindex="0" data-ps-field-settings="'+esc(f.id)+'" onclick="psOpenColumnFieldSettings(event)" onkeydown="psOpenColumnFieldSettings(event)" title="'+esc(fieldSettingsTitle)+'" style="cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-decoration-color:#b9c2ce;text-underline-offset:4px">'+esc(f.field_name)+'</span>';
   return '<th title="'+esc(f.formula||'')+'">'+fieldHeader+(fxSub||unitSub)+'</th>';
  }).join('');
  const salesRange=state.salesPeriodAvailable?psGetSalesPeriodRange():null;
  const salesLang=typeof getLang==='function'?getLang():'zh';
  const visibleSystemKeys=new Set(visibleSystemColumns.map(column=>column.key));
  const showForecast=visibleSystemKeys.has('__forecast_avg_sales'),showTurnover=visibleSystemKeys.has('__available_turnover'),showProjectedWac=visibleSystemKeys.has('__projected_wac'),showStock=visibleSystemKeys.has('__stock_qty'),showSales=visibleSystemKeys.has('__sales_period')||visibleSystemKeys.has('__sales_contribution');
  const categoryPlan=psBuildRenderCategoryPlan(visibleFields);
  const rows=state.rows.map(r=>{
   const categoryFields=categoryPlan.byCategory.get(String(r.category||'').trim());
   const cells=visibleFields.map(f=>{
    if(!categoryPlan.unrestricted.has(f)&&!(categoryFields&&categoryFields.has(f)))return '<td class="ps-value ps-muted"'+psSortValueAttr(null)+'>&mdash;</td>';
    const v=r.values?r.values[f.field_key]:null;
    if(f.field_key==='srp'){
     const dirty=state.dirty[r.sku_code]&&Object.prototype.hasOwnProperty.call(state.dirty[r.sku_code],'srp');const shown=dirty&&state.dirty[r.sku_code].srp!=null?state.dirty[r.sku_code].srp:r.srp;
     const isReference=f.field_type==='reference';
     const inputHint=isReference?tr('srpReferenceManualHint'):tr('srpManualHint');
     const referenceScale=isReference&&f.display_format==='percent'&&f.reference_value_type==='formula'?100:1;
     const places=isReference&&f.decimal_places!=null?Math.max(0,Math.min(6,Number(f.decimal_places)||0)):2;
     const inputValue=shown==null?'':(isReference?formatAmountInput(Number(shown)*referenceScale,places):formatAmountInput(shown,2));
     const decimalPlacesAttribute=isReference?'data-decimal-places="'+places+'"':'data-decimal-places="2"';
     const quoteCode=String(r.value_currencies&&r.value_currencies.srp||'').trim().toUpperCase();
     const unitLabel=isReference
      ?(r.srp_source==='manual'?(f.display_format==='percent'?'%':(f.unit||scheme.currency||'')):(f.reference_sync_quotation&&quoteCode?(currencySymbol(quoteCode)||quoteCode):(f.display_format==='percent'||(f.display_format==='auto'&&f.reference_value_type==='percent')?'%':(f.unit||''))))
      :currency();
     return '<td class="ps-value ps-srp"'+psSortValueAttr(shown)+'><input class="ps-input ps-srp-input '+(dirty?'dirty':'')+'" type="text" inputmode="decimal" '+decimalPlacesAttribute+' data-value-scale="'+referenceScale+'" value="'+esc(inputValue)+'" data-sku="'+esc(r.sku_code)+'" data-field="srp" onfocus="psPrepareAmountInput(this)" oninput="psMarkDirty(this)" onblur="psFormatAmountInput(this)" title="'+esc(inputHint)+'"><span class="ps-unit">'+esc(unitLabel)+'</span></td>';
    }
    if(Number(f.sync_wac||0)===1){const lc=r.landing_cost||null,unit=(lc&&lc.currency)||f.unit||scheme.currency||'';const rawDate=lc&&(lc.last_inbound_date||lc.confirmed_at)||'',wacDate=String(rawDate).slice(0,10),meta=wacDate?esc(wacDate):'',missingWac=v==null,wacError=r.formula_errors&&r.formula_errors[f.field_key]||'',title=missingWac?(wacError||tr('wacMissingStatus')):meta,valueHtml=missingWac?'<span style="color:#d97706;font-size:12px">'+esc(tr('wacMissingStatus'))+'</span>':esc(unit)+' '+fmt(v);return '<td class="ps-value ps-calc-hover" data-calc-hover="1" data-calc-kind="sync_wac" data-sku="'+esc(r.sku_code)+'" data-field-key="'+esc(f.field_key)+'"'+psSortValueAttr(v)+' title="'+esc(title)+'"><div class="ps-landing-value">'+valueHtml+'</div>'+(!missingWac&&meta?'<div class="ps-landing-meta">'+meta+'</div>':'')+'</td>';}
    if(Number(f.sync_quotation||0)===1||(f.field_type==='reference'&&f.reference_sync_quotation===true)){const code=String(r.value_currencies&&r.value_currencies[f.field_key]||'').trim().toUpperCase(),symbol=currencySymbol(code);return '<td class="ps-value ps-calc-hover" data-calc-hover="1" data-calc-kind="sync_quotation" data-sku="'+esc(r.sku_code)+'" data-field-key="'+esc(f.field_key)+'"'+psSortValueAttr(v)+' title="'+esc(code)+'">'+(v==null?'&mdash;':(symbol?esc(symbol)+' ':'')+fmt(v))+'</td>';}
    if(f.field_type==='formula'||f.field_type==='reference'){const formulaError=r.formula_errors&&r.formula_errors[f.field_key]||'',missingWac=v==null&&isMissingConfirmedWacError(formulaError),errorStatus=formulaErrorStatusText(formulaError),shown=v==null&&!formulaError&&psRuleGap(f,r)?psRuleGapCell():missingWac?esc(tr('wacMissingStatus')):(errorStatus?esc(errorStatus):(f.field_key==='srp'&&f.field_type!=='reference'?(v==null?'&mdash;':esc(scheme.currency||'')+' '+fmt(v)):fieldText(v,f)));return '<td class="ps-value ps-calc-hover" data-calc-hover="1" data-calc-kind="'+(f.field_type==='reference'?'reference':'formula')+'" data-sku="'+esc(r.sku_code)+'" data-field-key="'+esc(f.field_key)+'"'+psSortValueAttr(v)+' aria-label="'+esc(formulaError||f.field_name||f.formula||'')+'">'+(formulaError?'<span style="color:#d97706">!</span> ':'')+shown+'</td>';}
    const dirty=state.dirty[r.sku_code]&&Object.prototype.hasOwnProperty.call(state.dirty[r.sku_code],f.field_key);const shown=dirty?state.dirty[r.sku_code][f.field_key]:v;const isAmountInput=f.field_type==='amount'||(f.field_type!=='percent'&&f.display_format==='amount');const inputPlaces=f.decimal_places==null?2:Number(f.decimal_places);const inputAttrs=isAmountInput?' inputmode="decimal" data-decimal-places="'+(Number.isFinite(inputPlaces)?Math.max(0,Math.min(6,inputPlaces)):2)+'" onfocus="psPrepareAmountInput(this)" onblur="psFormatAmountInput(this)"':'';const inputValue=shown==null?'':(isAmountInput?formatAmountInput(shown,inputPlaces):String(shown));return '<td class="ps-value"'+psSortValueAttr(shown)+'><input class="ps-input '+(dirty?'dirty':'')+'" type="'+(isAmountInput?'text':'number')+'" '+(isAmountInput?'':'step="0.01" ')+inputAttrs+' value="'+esc(inputValue)+'" data-sku="'+esc(r.sku_code)+'" data-field="'+esc(f.field_key)+'" oninput="psMarkDirty(this)" aria-label="'+esc(f.field_name||f.field_key)+'">'+(f.field_type==='percent'?'<span class="ps-unit">%</span>':(f.field_type==='amount'?'<span class="ps-unit">'+esc(f.unit||scheme.currency||'')+'</span>':(f.unit?'<span class="ps-unit">'+esc(f.unit)+'</span>':'')))+'</td>';
   }).join('');
   const forecastAvg = r.forecast_avg_sales;
   const forecastAvgText = !showForecast || forecastAvg == null ? '—' : psFormatNumber(Number(forecastAvg) || 0,0,2);
   const availableTurnover = r.available_turnover;
   const availableTurnoverText = !showTurnover || availableTurnover == null ? '—' : psFormatNumber(Number(availableTurnover),1,1);
   const projectedWacValue = showProjectedWac ? r.projected_wac : null;
   const projectedWacMeta = showProjectedWac ? (r.projected_wac_meta || {}) : {};
   const projectedWacCurrency = projectedWacMeta.currency || state.scheme.currency || '';
   const projectedWacText = projectedWacValue == null ? '—' : (projectedWacCurrency ? esc(projectedWacCurrency)+' ' : '')+psFormatNumber(Number(projectedWacValue),2,2);
   const projectedWacBatchCount = projectedWacMeta.inbound_batch_count != null
    ? Number(projectedWacMeta.inbound_batch_count)
    : (Array.isArray(projectedWacMeta.inbound_batches) ? projectedWacMeta.inbound_batches.length : ((projectedWacMeta.batches || []).length + (projectedWacMeta.unestimated_batches || []).length));
   const projectedWacSub = projectedWacBatchCount > 0
    ? '<div class="ps-stock-meta">'+esc(tr('projectedWacBatchCount').replace('{count}',String(projectedWacBatchCount)))+'</div>'
    : '';
   const projectedWacCell = !showProjectedWac?'':'<td class="ps-value ps-projected-wac" data-ps-projected-wac="1" tabindex="0" aria-haspopup="true" aria-expanded="false" aria-label="'+esc(tr('projectedWacCardTitle')+' '+r.sku_code)+'"'+psSortValueAttr(projectedWacValue)+'><div>'+projectedWacText+'</div>'+projectedWacSub+'</td>';
   const daysSinceInbound = r.days_since_last_inbound;
   const inboundMeta = !showStock ? '' : daysSinceInbound == null
    ? tr('daysSinceInboundUnknown')
    : tr('daysSinceInbound').replace('{days}',psFormatNumber(Number(daysSinceInbound),0,3));
   const salesMetric=showSales?psSalesPeriodMetricForRow(r):null;
   const salesSortValue=state.salesPeriodAvailable?Number(salesMetric&&salesMetric.current||0):null;
   const contributionSortValue=state.salesPeriodAvailable&&salesMetric&&salesMetric.sortValue!=null?salesMetric.sortValue:null;
   const systemCells=visibleSystemColumns.map(column=>psSystemColumnCellHtml(column,{row:r,salesMetric,salesSortValue,contributionSortValue,salesRange,salesLang,forecastAvg,forecastAvgText,availableTurnover,availableTurnoverText,projectedWacCell,inboundMeta})).join('');
   const groupCategory=String(r.category||'').trim()||'未分类';
   return '<tr data-sku="'+esc(r.sku_code)+'" data-ps-category="'+esc(groupCategory)+'" data-ps-category-label="'+esc(psCategoryDisplayName(groupCategory))+'">'+systemCells+cells+'</tr>';
  }).join('');
 const dirtyCount=psDirtyCount();
 html+='<div class="ps-card"><div class="ps-table-wrap"><table><thead><tr>'+head+'</tr></thead><tbody>'+rows+'</tbody></table></div><div class="ps-bottom"><span>'+tr('importHint')+'</span><span class="'+(dirtyCount?'ps-dirty':'')+'">'+(dirtyCount?dirtyCount+' unsaved':'')+'</span></div></div></div></div>';
 el.innerHTML=html;psBindProjectedWacPopover();psBindCalculationPopover();const viewNode=el.querySelector('#ps-scheme-view-host .ps-scheme-view');const viewTable=viewNode&&viewNode.querySelector('.ps-table-wrap table');if(viewTable)psTableColumnCache.set(viewTable,{keys:visibleSystemColumns.map(column=>String(column.key)).concat(visibleFields.map(field=>String(field.id))),headers:new Map(),cells:new WeakMap()});psStoreSchemeView(scheme.id,viewNode);initPriceSystemTableSort(viewNode);psApplyWorkspaceGrouping(viewNode);psWorkspaceRefreshControls();psFocusSync(viewTable);psCompareSync(viewTable);psApplyFrozenColumns(viewNode);psMountSalesPeriodPicker(viewNode);psRefreshSalesPeriodMetrics(scheme.id,psGetSalesPeriodRange(),viewNode);updateSave();
}
function updateSave(){const b=document.getElementById('ps-save-btn');if(!b)return;const n=psDirtyCount(),saving=!!state.saveSaving,label=saving?tr('saving'):tr('save')+(n?' ('+n+')':'');const disabled=saving||!n;if(b.disabled!==disabled)b.disabled=disabled;if(b.textContent!==label)b.textContent=label;b.setAttribute('aria-busy',String(saving));}
window.psSelectScheme=async function(id){
 if(String(id||'')===String(state.schemeId||''))return;
 const n=psDirtyCount();
 if(n&&!confirm(tr('unsaved'))){main();return;}
 psCaptureSchemeView(state.schemeId);
 if(n){psSetDirtyState({});psRemoveSchemeView(state.schemeId);}
 await loadData(id,{useCache:true});
};
window.psPrepareAmountInput=function(input){if(!input)return;const before=String(input.value||''),position=Number.isFinite(input.selectionStart)?input.selectionStart:before.length,clean=before.replace(/,/g,''),nextPosition=before.slice(0,position).replace(/,/g,'').length;input.value=clean;if(typeof input.setSelectionRange==='function')input.setSelectionRange(nextPosition,nextPosition);};
window.psFormatAmountInput=function(input){if(!input)return;const raw=String(input.value==null?'':input.value).replace(/,/g,'').trim();if(raw===''){input.value='';return;}const n=Number(raw);if(!Number.isFinite(n))return;input.value=formatAmountInput(n,input.getAttribute('data-decimal-places'));};
const psFormulaPreviewTimers = new Map();
const psFormulaPreviewSequences = new Map();
const psFormulaPreviewQueue = new Map();
const psFormulaPreviewInteractiveQueue = new Map();
const psFormulaPreviewActive = new Set();
const PS_FORMULA_PREVIEW_MAX_ACTIVE = 4;
let psFormulaPreviewSequence = 0;
const psFormulaPreviewDomRows = new WeakMap();
const psFormulaPreviewDomCells = new WeakMap();
function psGetFormulaPreviewDomRow(skuCode){
 const tbody=document.querySelector('#ps-root .ps-table-wrap tbody');
 if(!tbody)return null;
 let rows=psFormulaPreviewDomRows.get(tbody);
 if(!rows||rows.size!==tbody.children.length){
  rows=new Map();
  Array.prototype.forEach.call(tbody.children,row=>{const sku=String(row.getAttribute('data-sku')||'');if(sku&&!rows.has(sku))rows.set(sku,row);});
  psFormulaPreviewDomRows.set(tbody,rows);
 }
 return rows.get(String(skuCode||''))||null;
}
function psGetFormulaPreviewDomCell(tableRow,fieldKey){
 if(!tableRow)return null;
 const key=String(fieldKey||'');
 let cells=psFormulaPreviewDomCells.get(tableRow);
 if(!cells){
  cells=new Map();
  tableRow.querySelectorAll('td[data-field-key]').forEach(cell=>{const cellKey=String(cell.getAttribute('data-field-key')||'');if(cellKey&&!cells.has(cellKey))cells.set(cellKey,cell);});
  psFormulaPreviewDomCells.set(tableRow,cells);
 }
 const visibleCell=cells.get(key);
 if(visibleCell)return visibleCell;
 // Formula previews must also update a column detached by the visibility manager;
 // otherwise showing that column later would reveal stale values.
 const field=psGetCalculationFieldByKey(key);
 const table=tableRow.closest&&tableRow.closest('table');
 const cache=table&&psTableColumnCache.get(table);
 const detached=field&&cache&&cache.cells.get(tableRow)&&cache.cells.get(tableRow).get(String(field.id));
 if(detached)cells.set(key,detached);
 return detached||null;
}
function cancelPendingPriceSystemFormulaPreviews(){
 psFormulaPreviewTimers.forEach(timer=>clearTimeout(timer));
 psFormulaPreviewTimers.clear();
 psFormulaPreviewQueue.clear();
 psFormulaPreviewInteractiveQueue.clear();
 psFormulaPreviewSequences.clear(); // globally unique sequence IDs prevent old responses matching new tasks
}
function updatePriceSystemFormulaPreview(skuCode,preview){
 const row=psGetCalculationRowBySku(skuCode);
 if(!row)return;
 row.values=Object.assign({},row.values||{},preview.values||{});
 row.srp=preview.srp==null?null:Number(preview.srp);
 row.srp_source=preview.srp_source||'';
 row.formula_context=Object.assign({},row.formula_context||{},preview.formula_context||{});
 row.formula_exchange_rates=Object.assign({},row.formula_exchange_rates||{},preview.formula_exchange_rates||{});
 state.formulaFx=Object.assign({},state.formulaFx||{},preview.formula_fx||{});
 row.formula_errors=preview.formula_errors||{};
 const tableRow=psGetFormulaPreviewDomRow(skuCode);
 if(!tableRow)return;
 state.fields.forEach(field=>{
  if(field.field_type!=='formula'||field.field_key==='srp')return;
  const cell=psGetFormulaPreviewDomCell(tableRow,field.field_key);
  if(!cell)return;
  const value=Object.prototype.hasOwnProperty.call(preview.values||{},field.field_key)
   ?preview.values[field.field_key]
   :(row.values||{})[field.field_key];
  const formulaError=(preview.formula_errors||{})[field.field_key]||'';
  const missingWac=value==null&&isMissingConfirmedWacError(formulaError);
  const errorStatus=formulaErrorStatusText(formulaError);
  const shown=value==null&&!formulaError&&psRuleGap(field,row)?psRuleGapCell():missingWac?esc(tr('wacMissingStatus')):(errorStatus?esc(errorStatus):fieldText(value,field));
  const html=(formulaError?'<span style="color:#d97706">!</span> ':'')+shown;
  const title=formulaError||field.formula||'';
  // Skip unchanged DOM writes, but still refresh the exact sort value when display rounding hides a change.
  if(cell.innerHTML!==html)cell.innerHTML=html;
  if(cell.title!==title)cell.title=title;
  if(cell.getAttribute('data-sort-value')!==(value==null?'':String(value)))cell.setAttribute('data-sort-value',value==null?'':String(value));
 });
 const srpInput=tableRow.querySelector('input.ps-input[data-field="srp"]');
 if(srpInput){
  const dirty=state.dirty[skuCode]||{};
  const hasDirtySrp=Object.prototype.hasOwnProperty.call(dirty,'srp');
  if((hasDirtySrp&&dirty.srp===null&&document.activeElement!==srpInput)||(!hasDirtySrp&&row.srp_source==='formula')){
   const formatted=formatAmountInput(row.srp,2);
   if(srpInput.value!==formatted)srpInput.value=formatted;
  }
  const srpCell=srpInput.closest('td');
  if(srpCell&&srpCell.getAttribute('data-sort-value')!==(row.srp==null?'':String(row.srp)))srpCell.setAttribute('data-sort-value',row.srp==null?'':String(row.srp));
 }
 // Formula previews update values only. Keep the current row order stable;
 // re-sorting is reserved for an explicit click on a table header.
}
async function runPriceSystemFormulaPreview(skuCode,schemeId,sequence){
 if(state.schemeId!==schemeId||psFormulaPreviewSequences.get(skuCode)!==sequence)return;
 const row=psGetCalculationRowBySku(skuCode);
 if(!row)return;
 const dirty=state.dirty[skuCode]||{};
 const context=Object.assign({},row.formula_context||{},row.values||{});
 Object.keys(dirty).forEach(key=>{context[key]=dirty[key]==null?0:Number(dirty[key]);});
 const manualSrp=Object.prototype.hasOwnProperty.call(dirty,'srp')
  ?dirty.srp
  :(row.srp_source==='manual'?row.srp:null);
 try{
  const preview=await api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/formula/recalculate-preview','POST',{
   sku_code:skuCode,context,manual_srp:manualSrp,value_currencies:row.value_currencies||{}
  });
  if(state.schemeId!==schemeId||psFormulaPreviewSequences.get(skuCode)!==sequence)return;
  updatePriceSystemFormulaPreview(skuCode,preview);
 }catch(error){
  if(state.schemeId===schemeId&&psFormulaPreviewSequences.get(skuCode)===sequence)err(error);
 }
}
// Preview is read-only, but each request can perform multiple database reads.
// Prefer interactive edits over queued post-save previews; do not scan the full bulk queue.
function psTakeFormulaPreviewTask(queue){
 for(const task of queue.values()){
  if(psFormulaPreviewActive.has(task.key))continue;
  queue.delete(task.key);
  return task;
 }
 return null;
}
function psDrainFormulaPreviewQueue(){
 while(psFormulaPreviewActive.size<PS_FORMULA_PREVIEW_MAX_ACTIVE){
  const next=psTakeFormulaPreviewTask(psFormulaPreviewInteractiveQueue)||psTakeFormulaPreviewTask(psFormulaPreviewQueue);
  if(!next)return;
  const {key,schemeId,sequence}=next;
  if(state.schemeId!==schemeId||psFormulaPreviewSequences.get(key)!==sequence){
   if(psFormulaPreviewSequences.get(key)===sequence)psFormulaPreviewSequences.delete(key);
   continue;
  }
  psFormulaPreviewActive.add(key);
  const finish=()=>{
   psFormulaPreviewActive.delete(key);
   if(psFormulaPreviewSequences.get(key)===sequence)psFormulaPreviewSequences.delete(key);
   psDrainFormulaPreviewQueue();
  };
  runPriceSystemFormulaPreview(key,schemeId,sequence).then(finish,finish);
 }
}
function schedulePriceSystemFormulaPreview(skuCode,interactive=true){
 const key=String(skuCode||'');
 if(!key||!state.schemeId||!state.fields.some(field=>field.field_type==='formula'))return;
 const sequence=++psFormulaPreviewSequence;
 psFormulaPreviewSequences.set(key,sequence);
 const previous=psFormulaPreviewTimers.get(key);
 if(previous)clearTimeout(previous);
 psFormulaPreviewQueue.delete(key);
 psFormulaPreviewInteractiveQueue.delete(key);
 const schemeId=state.schemeId;
 const timer=setTimeout(()=>{
  psFormulaPreviewTimers.delete(key);
  if(state.schemeId!==schemeId||psFormulaPreviewSequences.get(key)!==sequence){
   if(psFormulaPreviewSequences.get(key)===sequence)psFormulaPreviewSequences.delete(key);
   return;
  }
  const queue=interactive?psFormulaPreviewInteractiveQueue:psFormulaPreviewQueue;
  queue.set(key,{key,schemeId,sequence});
  psDrainFormulaPreviewQueue();
 },220);
 psFormulaPreviewTimers.set(key,timer);
}
window.psMarkDirty=function(input){
 const sku=input.getAttribute('data-sku'),key=input.getAttribute('data-field'),raw=String(input.value==null?'':input.value).replace(/,/g,'').trim();
 const sortCell=input.closest&&input.closest('td');
 if(sortCell)sortCell.setAttribute('data-sort-value',raw!==''&&Number.isFinite(Number(raw))?raw:'');
 if(raw!==''&&!Number.isFinite(Number(raw)))return;
 if(!state.dirty[sku])state.dirty[sku]={};
 if(!Object.prototype.hasOwnProperty.call(state.dirty[sku],key))state.dirtyCount++;
 state.dirty[sku][key]=raw===''?null:Number(raw);
 const valueScale=key==='srp'?Math.max(1,Number(input.getAttribute('data-value-scale')||1)):1;
 if(raw!==''&&valueScale!==1)state.dirty[sku][key]=Number(raw)/valueScale;
 input.classList.add('dirty');
 updateSave();
 const b=document.querySelector('#ps-root .ps-bottom span:last-child');
 if(b){
  const n=psDirtyCount();
  const label=n?n+' unsaved':'';
  if(b.textContent!==label)b.textContent=label;
  b.classList.toggle('ps-dirty',n>0);
 }
 schedulePriceSystemFormulaPreview(sku);
};
function psApplySavedDirtySnapshot(snapshot,schemeId){
 if(state.schemeId!==schemeId)return;
 const savedSkus=Object.keys(snapshot||{});
 savedSkus.forEach(sku=>{
  const saved=snapshot[sku]||{};
  const row=psGetCalculationRowBySku(sku);
  if(row){
   row.values=Object.assign({},row.values||{});
   Object.keys(saved).forEach(key=>{
    if(key==='srp'){
     row.srp=saved[key];
     row.srp_source=saved[key]==null?'formula':'manual';
    }else row.values[key]=saved[key];
   });
  }
  const tableRow=psGetFormulaPreviewDomRow(sku);
  if(!tableRow)return;
  const inputsByField=new Map();
  tableRow.querySelectorAll('input.ps-input[data-field]').forEach(el=>{const key=String(el.getAttribute('data-field'));if(!inputsByField.has(key))inputsByField.set(key,el);});
  Object.keys(saved).forEach(key=>{
   const current=state.dirty[sku]||{};
   const stillDirty=Object.prototype.hasOwnProperty.call(current,key);
   let input=inputsByField.get(String(key));
   if(!input){
    const field=psGetCalculationFieldByKey(key);
    const table=tableRow.closest&&tableRow.closest('table');
    const cache=table&&psTableColumnCache.get(table);
    const detached=field&&cache&&cache.cells.get(tableRow)&&cache.cells.get(tableRow).get(String(field.id));
    input=detached&&detached.querySelector('input.ps-input[data-field]');
   }
   if(input){
    input.classList.toggle('dirty',stillDirty);
    if(!stillDirty){
     const field=key==='srp'?null:psGetCalculationFieldByKey(key);
     const value=key==='srp'?saved[key]:saved[key];
     const places=field&&field.decimal_places!=null?Math.max(0,Math.min(6,Number(field.decimal_places)||0)):2;
     input.value=value==null?'':(field&&(field.field_type==='amount'||(field.field_type!=='percent'&&field.display_format==='amount'))?formatAmountInput(value,places):(key==='srp'?formatAmountInput(value,2):String(value)));
    }
    const sortCell=input.closest&&input.closest('td');
    if(sortCell)sortCell.setAttribute('data-sort-value',input.value==null?'':String(input.value).replace(/,/g,'').trim());
   }
  });
 });
}
window.psSaveChanges=async function(){
 if(state.saveSaving)return;
 const snapshot={};
 Object.keys(state.dirty).forEach(sku=>{snapshot[sku]=Object.assign({},state.dirty[sku]||{});});
 const rows=Object.keys(snapshot).map(sku=>{const values=Object.assign({},snapshot[sku]),row={sku_code:sku,values};if(Object.prototype.hasOwnProperty.call(values,'srp')){row.srp=values.srp;delete row.values.srp;}return row;}).filter(row=>Object.keys(row.values).length||Object.prototype.hasOwnProperty.call(row,'srp'));
 if(!rows.length)return;
 const schemeId=String(state.schemeId||'');
 state.saveSaving=true;
 const button=document.getElementById('ps-save-btn');
 if(button)updateSave();
 try{
  await api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/values','POST',{rows});
  if(state.schemeId!==schemeId)return;
  // Clear only the exact values included in this request. Edits made while the
  // request was in flight remain dirty and are never silently discarded.
  Object.keys(snapshot).forEach(sku=>{
   const current=state.dirty[sku];if(!current)return;
   Object.keys(snapshot[sku]).forEach(key=>{if(Object.prototype.hasOwnProperty.call(current,key)&&Object.is(current[key],snapshot[sku][key]))delete current[key];});
   if(!Object.keys(current).length)delete state.dirty[sku];
  });
  psSetDirtyState(state.dirty);
  psApplySavedDirtySnapshot(snapshot,schemeId);
  Object.keys(snapshot).forEach(sku=>schedulePriceSystemFormulaPreview(sku,!!state.dirty[sku]));
  updateSave();
  const bottom=document.querySelector('#ps-root .ps-bottom span:last-child');
  if(bottom){const n=psDirtyCount();bottom.textContent=n?n+' unsaved':'';bottom.classList.toggle('ps-dirty',n>0);}
  if(typeof showToast==='function')showToast(tr('saved'),'success');
 }catch(e){err(e);updateSave();}
 finally{state.saveSaving=false;updateSave();}
};
function readSchemeCreateFormValues(){
 return {
  country:document.getElementById('ps-country')?.value||'',
  brand:document.getElementById('ps-brand')?.value||'',
  sales_channel:document.getElementById('ps-channel')?.value||'',
  shop_name:document.getElementById('ps-shop')?.value||'',
  currency:document.getElementById('ps-currency')?.value||'',
  sourceId:document.getElementById('ps-copy-source')?.value||state.schemeCopySourceId||''
 };
}
function renderSchemeCreateModal(values){
 const v=values||{};
 const mode=state.schemeCreateMode==='copy'?'copy':'blank';
 const countries=state.countries.map(x=>'<option value="'+esc(x.name)+'" data-currency="'+esc(x.default_currency||'')+'" '+(x.name===v.country?'selected':'')+'>'+esc(psCountryDisplayName(x.name))+'</option>').join('');
 const brands=state.brands.map(x=>'<option value="'+esc(x)+'" '+(x===v.brand?'selected':'')+'>'+esc(x)+'</option>').join('');
 const sourceSchemes=state.schemes.slice().sort((a,b)=>schemeLabel(a).localeCompare(schemeLabel(b)));
 if(!state.schemeCopySourceId&&sourceSchemes.length)state.schemeCopySourceId=sourceSchemes[0].id;
 const sourceId=v.sourceId||state.schemeCopySourceId||'';
 const sourceOptions=sourceSchemes.map(s=>'<option value="'+esc(s.id)+'" '+(String(s.id)===String(sourceId)?'selected':'')+'>'+esc(schemeLabel(s))+'</option>').join('');
 const modeSwitch='<div class="ps-scheme-mode-switch"><button type="button" class="ps-btn '+(mode==='blank'?'primary':'')+'" onclick="psSetSchemeCreateMode(\'blank\')">'+tr('blankScheme')+'</button><button type="button" class="ps-btn '+(mode==='copy'?'primary':'')+'" onclick="psSetSchemeCreateMode(\'copy\')" '+(!sourceSchemes.length?'disabled':'')+'>'+tr('copyScheme')+'</button></div>';
 const sourceSection=mode==='copy'
  ? '<section class="ps-scheme-section" style="margin-bottom:14px"><h3 class="ps-scheme-section-title">'+tr('copyScheme')+'</h3><div class="ps-scheme-grid"><div class="ps-scheme-field full"><label for="ps-copy-source">'+tr('copySource')+'</label><select id="ps-copy-source" onchange="psCopySourceChanged()"><option value="">'+tr('copySourcePlaceholder')+'</option>'+sourceOptions+'</select></div></div></section><p class="ps-scheme-copy-help">'+tr('copySchemeHelp')+'</p>'
  : '';
 const body='<div class="ps-scheme-create"><p class="ps-scheme-intro">'+tr('subtitle')+'</p>'+modeSwitch+sourceSection+'<section class="ps-scheme-section"><h3 class="ps-scheme-section-title">'+tr('basicInfo')+'</h3><div class="ps-scheme-grid"><div class="ps-scheme-field"><label for="ps-country">'+tr('country')+'</label><select id="ps-country" onchange="psCountryChanged()"><option value="">'+tr('selectCountry')+'</option>'+countries+'</select></div><div class="ps-scheme-field"><label for="ps-brand">'+tr('brand')+'</label><select id="ps-brand"><option value="">'+tr('selectBrand')+'</option>'+brands+'</select></div><div class="ps-scheme-field"><label for="ps-channel">'+tr('platform')+'</label><input id="ps-channel" value="'+esc(v.sales_channel||v.platform||'')+'" placeholder="Shopee / TikTok Shop / Offline"></div><div class="ps-scheme-field"><label for="ps-shop">'+tr('shop')+'</label><input id="ps-shop" value="'+esc(v.shop_name||'')+'" placeholder="'+tr('optionalStore')+'"></div><div class="ps-scheme-field"><label for="ps-currency">'+tr('currency')+'</label><input id="ps-currency" value="'+esc(v.currency||'')+'" placeholder="IDR / MYR / THB / SGD"><span class="ps-scheme-help">'+tr('defaultCurrencyHelp')+'</span></div></div></section></div>';
 const submitLabel=mode==='copy'?tr('copyAndCreate'):tr('confirm');
 state.modalLanguageRenderer=function(){renderSchemeCreateModal(readSchemeCreateFormValues());};
 openModal(tr('newScheme'),body,'<button class="btn btn-secondary" onclick="closeModal()">'+tr('cancel')+'</button><button class="btn btn-primary" onclick="psSaveScheme()">'+submitLabel+'</button>');
}
window.psOpenChannelSchemeModal=function(){
 if(!allowDiscardDirty())return;
 state.schemeCreateMode='blank';
 state.schemeCopySourceId=state.schemes.length?state.schemes[0].id:'';
 renderSchemeCreateModal({country:state.scheme&&state.scheme.country||'',brand:state.scheme&&state.scheme.brand||'',currency:state.scheme&&state.scheme.currency||''});
};
window.psOpenSchemeModal=function(){
 if(!allowDiscardDirty())return;
 state.schemeCreateMode='blank';
 state.schemeCopySourceId=state.schemes.length?state.schemes[0].id:'';
 renderSchemeCreateModal({});
};
window.psSetSchemeCreateMode=function(mode){
 if(mode==='copy'&&!state.schemes.length)return;
 const values=readSchemeCreateFormValues();
 state.schemeCreateMode=mode==='copy'?'copy':'blank';
 if(state.schemeCreateMode==='copy'){
  const source=state.schemes.find(s=>String(s.id)===String(values.sourceId))||state.schemes[0];
  values.sourceId=source?source.id:'';
  if(source&&!values.brand)values.brand=source.brand||'';
  state.schemeCopySourceId=values.sourceId;
 }
 renderSchemeCreateModal(values);
};
window.psCopySourceChanged=function(){
 const sourceId=document.getElementById('ps-copy-source')?.value||'';
 state.schemeCopySourceId=sourceId;
 const source=state.schemes.find(s=>String(s.id)===String(sourceId));
 const brand=document.getElementById('ps-brand');
 if(source&&brand&&!brand.value)brand.value=source.brand||'';
};
window.psCountryChanged=function(){const s=document.getElementById('ps-country'),o=s&&s.options[s.selectedIndex],c=document.getElementById('ps-currency');if(o&&c&&!c.value)c.value=o.getAttribute('data-currency')||'';};
window.psSaveScheme=async function(){
 const country=document.getElementById('ps-country')?.value||'';
 const brand=document.getElementById('ps-brand')?.value||'';
 const sales_channel=document.getElementById('ps-channel')?.value.trim()||'';
 const shop_name=document.getElementById('ps-shop')?.value.trim()||'';
 const currencyValue=document.getElementById('ps-currency')?.value.trim()||'';
 const isCopy=state.schemeCreateMode==='copy';
 const sourceId=isCopy?(document.getElementById('ps-copy-source')?.value||''):'';
 if(isCopy&&!sourceId){err(new Error(tr('copySourceRequired')));return;}
 if(!country||!brand||!sales_channel){err(new Error(!country?tr('selectCountry'):(!brand?tr('selectBrand'):tr('enterPlatform'))));return;}
 try{
  const endpoint=isCopy?'/api/price-system/schemes/'+encodeURIComponent(sourceId)+'/copy':'/api/price-system/schemes';
  const x=await api(endpoint,'POST',{country,brand,sales_channel,shop_name,currency:currencyValue});
  closeModal();
  await loadSchemes(x.id);
  if(typeof showToast==='function'){
   const messages=[isCopy?tr('copySchemeCreated'):tr('schemeCreated')];
   const detachedCount=Array.isArray(x.detached_reference_fields)?x.detached_reference_fields.length:0;
   if(detachedCount)messages.push(tr('copySchemeReferenceWarning').replace('{count}',String(detachedCount)));
   if(x.srp_reference_detached)messages.push(tr('copySchemeSrpReferenceWarning'));
   showToast(messages.join('；'),detachedCount||x.srp_reference_detached?'warning':'success');
  }
 }catch(e){err(e);}
};
window.psOpenFieldsModal=function(){
 if(!state.scheme||!allowDiscardDirty())return;
 const hiddenFieldIds=psGetHiddenFieldIds(state.schemeId,state.fields);
 const schemesById=new Map(state.schemes.map(item=>[String(item.id),item]));
 const systemRows=PS_SYSTEM_COLUMNS.map(column=>{
  const id=column.key,visible=!hiddenFieldIds.has(id),name=psSystemColumnLabel(column);
  const visibility='<label class="ps-field-visibility" title="'+esc(tr(visible?'hideField':'showField'))+'"><input type="checkbox" class="ps-field-visibility-input" data-field-id="'+esc(id)+'" '+(visible?'checked':'')+' '+(state.orderSaving?'disabled':'')+' onchange="psSetFieldVisibility(\''+esc(id)+'\',this.checked)" aria-label="'+esc(tr(visible?'hideField':'showField'))+'"><span class="ps-field-visibility-slider"></span></label>';
  const meta=column.key==='__sales_period'?psSalesPeriodRangeLabel(psGetSalesPeriodRange()):(column.key==='__stock_qty'?tr('daysSinceInboundHeader'):tr('systemColumnsHint'));
  return '<div class="ps-field-row ps-system-column-row'+(visible?'':' is-hidden')+'" data-field-id="'+esc(id)+'"><span class="ps-drag-handle ps-system-column-mark" aria-hidden="true">⌘</span><div class="ps-field-main"><div class="ps-field-top"><div><div class="ps-field-name">'+esc(name)+'</div><code class="ps-field-key">'+esc(id)+'</code></div><div class="ps-field-badges"><span class="ps-field-badge is-system">'+tr('systemField')+'</span></div></div><div class="ps-field-meta">'+esc(meta)+'</div></div><div class="ps-field-actions">'+visibility+'</div></div>';
 }).join('');
 const feeRows=state.fields.map(f=>{
  const typeKey=f.field_type==='reference'?'referenceType':(f.field_type==='amount'?'amount':(f.field_type==='percent'?'percent':(f.field_type==='formula'?'calc':'number')));
  const typeClass=f.field_type==='reference'?'type-reference':(f.field_type==='amount'?'type-amount':(f.field_type==='percent'?'type-percent':(f.field_type==='formula'?'type-formula':'')));
  const ruleCategories=f.field_type==='formula'&&f.formula_rules?Object.keys(psFieldCopyParseRules(f.formula_rules)):[];
  const displayCategories=ruleCategories.length?ruleCategories:cats(f);
  const categoryTags=displayCategories.length?displayCategories.map(c=>'<span class="ps-field-category">'+esc(psCategoryDisplayName(c))+'</span>').join(''):'<span class="ps-field-category all">'+tr('allCategories')+'</span>';
  const sourceScheme=schemesById.get(String(f.source_scheme_id||''));const referenceBadge=f.field_type==='reference'?'<span class="ps-field-badge type-reference">'+tr('sourceLabel')+'：'+esc((sourceScheme?(sourceScheme.sales_channel||sourceScheme.platform):'')+'.'+(f.source_field_key||''))+'</span>':'';const badges='<span class="ps-field-badge '+typeClass+'">'+tr(typeKey)+'</span>'+referenceBadge+(Number(f.sync_wac||0)===1?'<span class="ps-field-badge is-wac">'+tr('wacSource')+'</span>':'')+(Number(f.sync_quotation||0)===1?'<span class="ps-field-badge is-quote">'+tr('quoteSource')+'</span>':'')+(f.is_builtin_srp?'<span class="ps-field-badge is-system">'+tr('systemField')+'</span>':'');
  const remove=f.is_builtin_srp?'':'<button type="button" class="ps-field-action danger" onclick="psDeleteField(\''+esc(f.id)+'\')">'+tr('delete')+'</button>';
  const visible=!hiddenFieldIds.has(String(f.id));
  const hiddenClass=visible?'':' is-hidden';
  const visibility='<label class="ps-field-visibility" title="'+tr(visible?'hideField':'showField')+'"><input type="checkbox" class="ps-field-visibility-input" data-field-id="'+esc(f.id)+'" '+(visible?'checked':'')+' '+(state.orderSaving?'disabled':'')+' onchange="psSetFieldVisibility(\''+esc(f.id)+'\',this.checked)" aria-label="'+esc(tr(visible?'hideField':'showField'))+'"><span class="ps-field-visibility-slider"></span></label>';
  return '<div class="ps-field-row'+hiddenClass+'" data-field-id="'+esc(f.id)+'" ondragover="psFieldDragOver(event,this)" ondragleave="psFieldDragLeave(event,this)" ondrop="psFieldDrop(event,this)"><button type="button" class="ps-drag-handle" draggable="'+(state.orderSaving?'false':'true')+'" title="'+tr('fieldOrderHint')+'" aria-label="'+tr('fieldOrderHint')+'" ondragstart="psFieldDragStart(event,\''+esc(f.id)+'\')" onkeydown="psFieldMoveByKeyboard(event,\''+esc(f.id)+'\')" ondragend="psFieldDragEnd(event)">⠿</button><div class="ps-field-main"><div class="ps-field-top"><div><div class="ps-field-name">'+esc(priceFieldDisplayName(f))+'</div><code class="ps-field-key">'+esc(f.field_key)+'</code></div><div class="ps-field-badges">'+badges+'</div></div><div class="ps-field-meta">'+categoryTags+'</div></div><div class="ps-field-actions">'+visibility+'<button type="button" class="ps-field-action" onclick="psOpenFieldEditor(\''+esc(f.id)+'\')">'+tr('edit')+'</button>'+remove+'</div></div>';
 }).join('');
 const visibleCount=state.fields.length+PS_SYSTEM_COLUMNS.length-hiddenFieldIds.size;
 const countText=tr('fieldVisibilityCount').replace('{visible}',String(visibleCount)).replace('{total}',String(state.fields.length+PS_SYSTEM_COLUMNS.length));
 const freezeValue=psCurrentFreezeFieldKey();
 const freezeOptions=psFreezeColumnOptions().map(option=>'<option value="'+esc(option.key)+'" '+(option.key===freezeValue?'selected':'')+' '+(option.hidden?'disabled':'')+'>'+esc(option.label)+'</option>').join('');
 const freezeControl='<label class="ps-freeze-control" title="'+esc(tr('freezeHint'))+'"><span>'+tr('freezeTo')+'</span><select id="ps-freeze-field" class="ps-freeze-select" onchange="psSetFreezeField(this.value)" '+(state.freezeSaving?'disabled':'')+'>'+freezeOptions+'</select></label>';
 const body='<div class="ps-fields-manager"><div class="ps-fields-toolbar"><div><div class="ps-fields-title">'+tr('fieldOrderTitle')+'</div><div class="ps-fields-hint">'+(state.orderSaving?tr('savingOrder'):tr('fieldOrderHint'))+'</div></div><div class="ps-fields-toolbar-actions">'+freezeControl+'<span class="ps-fields-count" id="ps-fields-count">'+countText+'</span><button type="button" class="ps-fields-show-all" id="ps-fields-show-all" onclick="psShowAllFields()" '+(hiddenFieldIds.size&&!state.orderSaving?'':'disabled')+'>'+tr('showAllFields')+'</button><button type="button" class="ps-fields-copy" onclick="psOpenFieldCopyModal()" '+(state.schemes.some(item=>String(item.id)!==String(state.schemeId))&&!state.orderSaving?'':'disabled')+'>'+tr('copyFields')+'</button><button type="button" class="ps-fields-add" onclick="psOpenFieldEditor()" '+(state.orderSaving?'disabled':'')+'>＋ '+tr('add')+'</button></div></div><div class="ps-fields-section"><div class="ps-fields-section-heading"><strong>'+tr('systemColumns')+'</strong><span>'+tr('systemColumnsHint')+'</span></div><div class="ps-field-list">'+systemRows+'</div></div><div class="ps-fields-section"><div class="ps-fields-section-heading"><strong>'+tr('feeFields')+'</strong></div><div class="ps-field-list">'+(feeRows||'<div class="ps-fields-empty">'+tr('noFields')+'</div>')+'</div></div><div class="ps-fields-footnote">'+tr('fieldVisibilityHint')+'</div></div>';
 const footer='<button type="button" class="ps-field-modal-btn" onclick="psCloseFieldsModal()">'+tr('close')+'</button>';
 state.modalLanguageRenderer=function(){window.psOpenFieldsModal();};
 openModal(tr('fields'),body,footer,'modal-lg');
 const modal=document.getElementById('modal-content');if(modal)modal.classList.add('modal-price-fields');
 psUpdateFieldVisibilityUI();
};
const PS_FORMULA_RULES_CACHE_LIMIT=128;
const psFormulaRulesCache=new Map();
function psFieldCopyParseRules(value){
  if(value&&typeof value==='object'&&!Array.isArray(value))return value;
  const source=String(value||'{}');
  if(psFormulaRulesCache.has(source)){
    const cached=psFormulaRulesCache.get(source);
    psFormulaRulesCache.delete(source);psFormulaRulesCache.set(source,cached);
    return cached;
  }
  let parsed={};
  try{const result=JSON.parse(source);if(result&&typeof result==='object'&&!Array.isArray(result))parsed=result;}catch(_e){}
  psFormulaRulesCache.set(source,parsed);
  while(psFormulaRulesCache.size>PS_FORMULA_RULES_CACHE_LIMIT)psFormulaRulesCache.delete(psFormulaRulesCache.keys().next().value);
  return parsed;
}
function psFieldCopyTargetSrpConfigured(){
  const scheme=state.scheme||{};
  return !!((String(scheme.srp_source_scheme_id||'').trim()&&String(scheme.srp_source_field_key||'').trim())||String(scheme.srp_formula||'').trim()||Object.keys(psFieldCopyParseRules(scheme.srp_formula_rules)).length);
}
function psFieldCopyExistsInTarget(field){
  const key=String(field&&field.field_key||'');
  if(!key)return true;
  if(key==='srp'||(field&&field.is_builtin_srp))return psFieldCopyTargetSrpConfigured();
  return (state.fields||[]).some(targetField=>!targetField.is_builtin_srp&&String(targetField.field_key||'')===key);
}
function psFieldCopySelectableCount(){
  return (state.fieldCopyFields||[]).filter(field=>!psFieldCopyExistsInTarget(field)).length;
}
function psFieldCopyType(field){
  if(field&&field.field_type==='reference')return tr('referenceType');
  if(field&&field.field_type==='formula')return tr('calc');
  if(field&&field.field_type==='percent')return tr('percent');
  if(field&&field.field_type==='number')return tr('number');
  return tr('amount');
}
function psFieldCopyCategoryText(field){
  if(field&&field.is_builtin_srp)return tr('systemField');
  const rules=field&&field.field_type==='formula'?Object.keys(psFieldCopyParseRules(field.formula_rules)):[];
  const categories=rules.length?rules:cats(field||{});
  return categories.length?categories.join('、'):tr('allCategories');
}
function psFieldCopySourceSchemes(){
  return state.schemes.filter(item=>String(item.id)!==String(state.schemeId)).slice().sort((a,b)=>{
    const sameA=String(a.country||'')===String(state.scheme&&state.scheme.country||'')&&String(a.brand||'')===String(state.scheme&&state.scheme.brand||'');
    const sameB=String(b.country||'')===String(state.scheme&&state.scheme.country||'')&&String(b.brand||'')===String(state.scheme&&state.scheme.brand||'');
    if(sameA!==sameB)return sameA?-1:1;
    return schemeLabel(a).localeCompare(schemeLabel(b));
  });
}
function psRenderFieldCopyModal(){
  const schemesById=new Map(state.schemes.map(item=>[String(item.id),item]));
  const sources=psFieldCopySourceSchemes();
  const sourceOptions=sources.map(item=>'<option value="'+esc(item.id)+'" '+(String(item.id)===String(state.fieldCopySourceId)?'selected':'')+'>'+esc(schemeLabel(item))+'</option>').join('');
  const sourceControl=sources.length
    ?'<div class="ps-field-copy-source"><label for="ps-field-copy-source">'+tr('copyFieldsSource')+'</label><select id="ps-field-copy-source" onchange="psFieldCopySourceChanged(this.value)" '+(state.fieldCopyBusy?'disabled':'')+'><option value="">'+tr('copyFieldsSourcePlaceholder')+'</option>'+sourceOptions+'</select></div>'
    :'<div class="ps-field-copy-empty">'+tr('copyFieldsNoOtherSchemes')+'</div>';
  const rows=state.fieldCopyFields.map(field=>{
    const key=String(field.field_key||'');
    const isSrp=key==='srp'||!!field.is_builtin_srp;
    const exists=psFieldCopyExistsInTarget(field);
    const checked=state.fieldCopySelection.includes(key);
    const typeClass=field.field_type==='reference'?'type-reference':(field.field_type==='amount'?'type-amount':(field.field_type==='percent'?'type-percent':(field.field_type==='formula'?'type-formula':'')));
    const badges='<span class="ps-field-copy-badge '+typeClass+'">'+esc(psFieldCopyType(field))+'</span>'
      +(field.is_builtin_srp?'<span class="ps-field-copy-badge is-system">'+tr('systemField')+'</span>':'')
      +(Number(field.sync_wac||0)===1?'<span class="ps-field-copy-badge is-wac">'+tr('wacSource')+'</span>':'')
      +(Number(field.sync_quotation||0)===1?'<span class="ps-field-copy-badge is-quote">'+tr('quoteSource')+'</span>':'')
      +(exists?'<span class="ps-field-copy-badge is-existing">'+tr('copyFieldsAlreadyExists')+'</span>':'');
    const sourceScheme=schemesById.get(String(field.source_scheme_id||''));
    const referenceMeta=field.field_type==='reference'?' · '+tr('referenceSourceScheme')+': '+(sourceScheme?schemeLabel(sourceScheme):String(field.source_scheme_id||''))+' / '+String(field.source_field_key||''):'';
    return '<label class="ps-field-copy-row'+(exists?' is-existing':'')+'"><input type="checkbox" value="'+esc(key)+'" '+(checked?'checked':'')+' '+((state.fieldCopyBusy||exists)?'disabled':'')+' onchange="psToggleFieldCopySelection(this.value,this.checked)"><span class="ps-field-copy-main"><span class="ps-field-copy-top"><span class="ps-field-copy-name">'+esc(priceFieldDisplayName(field))+'</span><span class="ps-field-copy-badges">'+badges+'</span></span><code class="ps-field-copy-key">'+esc(key)+'</code><span class="ps-field-copy-meta">'+esc(psFieldCopyCategoryText(field)+referenceMeta)+'</span></span></label>';
  }).join('');
  const list=state.fieldCopyLoading
    ?'<div class="ps-field-copy-empty">'+tr('copyFieldsLoading')+'</div>'
    :(state.fieldCopyError?'<div class="ps-field-copy-empty">'+esc(state.fieldCopyError)+'</div>':(rows||'<div class="ps-field-copy-empty">'+tr('copyFieldsEmpty')+'</div>'));
  const selectedCount=state.fieldCopySelection.length;
  const body='<div class="ps-field-copy">'+sourceControl+'<div class="ps-field-copy-help">'+tr('copyFieldsHint')+'</div><div class="ps-field-copy-toolbar"><span id="ps-field-copy-count">'+tr('copyFieldsSelected').replace('{count}',String(selectedCount))+'</span><button type="button" onclick="psToggleAllFieldCopySelection()" '+(!psFieldCopySelectableCount()||state.fieldCopyLoading||state.fieldCopyBusy?'disabled':'')+'>'+((psFieldCopySelectableCount()&&selectedCount===psFieldCopySelectableCount())?tr('copyFieldsDeselectAll'):tr('copyFieldsSelectAll'))+'</button></div><div class="ps-field-copy-list">'+list+'</div></div>';
  const footer='<button type="button" class="ps-field-modal-btn" onclick="closeModal()">'+tr('cancel')+'</button><button type="button" id="ps-field-copy-confirm" class="ps-field-modal-btn primary" onclick="psConfirmCopyFields()" '+(!selectedCount||state.fieldCopyLoading||state.fieldCopyBusy||!state.fieldCopySourceId?'disabled':'')+'>'+(state.fieldCopyBusy?tr('loading'):tr('copyFieldsConfirm'))+'</button>';
  state.modalLanguageRenderer=function(){psRenderFieldCopyModal();};
  openModal(tr('copyFieldsTitle'),body,footer,'modal-lg');
  const modal=document.getElementById('modal-content');if(modal)modal.classList.add('modal-price-field-copy');
}
window.psOpenFieldCopyModal=function(){
  if(!state.scheme||!allowDiscardDirty())return;
  const sources=psFieldCopySourceSchemes();
  if(!sources.length){if(typeof showToast==='function')showToast(tr('copyFieldsNoOtherSchemes'),'warning');return;}
  state.fieldCopySourceId=sources[0].id;
  state.fieldCopyFields=[];
  state.fieldCopySelection=[];
  state.fieldCopyLoading=true;
  state.fieldCopyBusy=false;
  state.fieldCopyError='';
  psRenderFieldCopyModal();
  window.psLoadFieldCopySource(state.fieldCopySourceId);
};
window.psLoadFieldCopySource=async function(sourceId){
  const id=String(sourceId||'');
  if(!id)return;
  const requestId=(Number(window.__psFieldCopySourceRequest)||0)+1,targetSchemeId=String(state.schemeId||'');
  window.__psFieldCopySourceRequest=requestId;
  const stillCurrent=()=>window.__psFieldCopySourceRequest===requestId&&String(state.schemeId||'')===targetSchemeId&&state.fieldCopySourceId===id&&document.getElementById('modal-content')?.classList.contains('modal-price-field-copy');
  state.fieldCopyLoading=true;
  state.fieldCopyError='';
  psRenderFieldCopyModal();
  try{
    const data=await psFetchSchemeFieldCatalog(id);
    if(!stillCurrent())return;
    state.fieldCopyFields=Array.isArray(data.fields)?data.fields:[];
    state.fieldCopySelection=state.fieldCopyFields.filter(field=>!psFieldCopyExistsInTarget(field)).map(field=>String(field.field_key||'')).filter(Boolean);
    state.fieldCopyLoading=false;
    psRenderFieldCopyModal();
  }catch(error){
    if(!stillCurrent())return;
    state.fieldCopyLoading=false;
    state.fieldCopyError=String(error&&error.message||error);
    psRenderFieldCopyModal();
  }
};
window.psFieldCopySourceChanged=function(sourceId){
  if(state.fieldCopyBusy)return;
  state.fieldCopySourceId=String(sourceId||'');
  state.fieldCopyFields=[];
  state.fieldCopySelection=[];
  state.fieldCopyError='';
  if(!state.fieldCopySourceId){state.fieldCopyLoading=false;psRenderFieldCopyModal();return;}
  window.psLoadFieldCopySource(state.fieldCopySourceId);
};
window.psToggleFieldCopySelection=function(key,checked){
  if(state.fieldCopyBusy)return;
  const selected=new Set(state.fieldCopySelection);
  if(checked)selected.add(String(key));else selected.delete(String(key));
  state.fieldCopySelection=Array.from(selected);
  psUpdateFieldCopySelectionUI();
};
window.psToggleAllFieldCopySelection=function(){
  if(state.fieldCopyBusy||state.fieldCopyLoading)return;
  const all=state.fieldCopyFields.filter(field=>!psFieldCopyExistsInTarget(field)).map(field=>String(field.field_key||'')).filter(Boolean);
  state.fieldCopySelection=state.fieldCopySelection.length===all.length?[]:all;
  psUpdateFieldCopySelectionUI();
};
function psUpdateFieldCopySelectionUI(){
  const selected=new Set(state.fieldCopySelection);
  document.querySelectorAll('#modal-content.modal-price-field-copy .ps-field-copy-row input[type="checkbox"]').forEach(input=>{input.checked=selected.has(String(input.value||''));});
  const count=document.getElementById('ps-field-copy-count');
  if(count)count.textContent=tr('copyFieldsSelected').replace('{count}',String(selected.size));
  const allButton=document.querySelector('#modal-content.modal-price-field-copy .ps-field-copy-toolbar button');
  if(allButton){const selectableCount=psFieldCopySelectableCount();allButton.disabled=!selectableCount||state.fieldCopyLoading||state.fieldCopyBusy;allButton.textContent=selectableCount&&selected.size===selectableCount?tr('copyFieldsDeselectAll'):tr('copyFieldsSelectAll');}
  const confirm=document.getElementById('ps-field-copy-confirm');
  if(confirm)confirm.disabled=!selected.size||state.fieldCopyLoading||state.fieldCopyBusy||!state.fieldCopySourceId;
}
window.psConfirmCopyFields=async function(){
  const targetId=String(state.schemeId||''),sourceId=String(state.fieldCopySourceId||'');
  const modalWasOpen=!!document.getElementById('modal-content')?.classList.contains('modal-price-field-copy');
  const fieldKeys=state.fieldCopySelection.slice();
  if(!targetId||!sourceId||!fieldKeys.length||state.fieldCopyBusy)return;
  const sourceHiddenIds=psGetHiddenFieldIds(sourceId,state.fieldCopyFields);
  const sourceHiddenKeys=state.fieldCopyFields.filter(field=>sourceHiddenIds.has(String(field.id||''))).map(field=>String(field.field_key||'')).filter(Boolean);
  state.fieldCopyBusy=true;
  psRenderFieldCopyModal();
  try{
    const result=await api('/api/price-system/schemes/'+encodeURIComponent(targetId)+'/fields/copy','POST',{source_scheme_id:sourceId,field_keys:fieldKeys});
    psInvalidateAllSchemeCaches();
    await loadData(targetId,{useCache:false});
    const copiedKeys=new Set([...(result.copied_fields||[]).map(String),...(result.srp_copied?['srp']:[])]);
    const targetHiddenIds=psGetHiddenFieldIds(targetId,state.fields);
    state.fields.forEach(field=>{const key=String(field.field_key||''),id=String(field.id||'');if(!copiedKeys.has(key)||!id)return;if(sourceHiddenKeys.includes(key))targetHiddenIds.add(id);else targetHiddenIds.delete(id);});
    psSaveHiddenFieldIds(targetId,Array.from(targetHiddenIds));
    main();
    state.fieldCopyBusy=false;
    if(modalWasOpen&&document.getElementById('modal-content')?.classList.contains('modal-price-field-copy')){
      closeModal();
      window.psOpenFieldsModal();
    }
    const copied=Number(result.copied_count||0)+(result.srp_copied?1:0);
    const messages=[tr('copyFieldsResult').replace('{count}',String(copied))];
    const autoCount=(result.auto_included_fields||[]).length;
    if(autoCount)messages.push(tr('copyFieldsAutoIncluded').replace('{count}',String(autoCount)));
    const skipped=result.skipped_fields||[];
    if(skipped.length){
      messages.push(tr('copyFieldsSkipped').replace('{count}',String(skipped.length)));
      const names=skipped.map(item=>item.field_key==='srp'?'SRP':((state.fieldCopyFields.find(field=>String(field.field_key)===String(item.field_key))||{}).field_name||item.field_key)).filter(Boolean);
      if(names.length)messages.push(tr('copyFieldsSkippedNames').replace('{names}',names.join('、')));
    }
    const detachedCount=(result.detached_reference_fields||[]).length;
    if(detachedCount)messages.push(tr('copyFieldsReferenceWarning').replace('{count}',String(detachedCount)));
    if(result.srp_reference_detached)messages.push(tr('copyFieldsSrpReferenceWarning'));
    if(typeof showToast==='function')showToast(messages.join('；'),copied?(detachedCount||result.srp_reference_detached?'warning':'success'):'warning');
  }catch(error){
    state.fieldCopyBusy=false;
    if(modalWasOpen&&document.getElementById('modal-content')?.classList.contains('modal-price-field-copy'))psRenderFieldCopyModal();
    err(error);
  }
};
window.__psFieldVisibilityNeedsTableRefresh=false;
window.psCloseFieldsModal=function(){
 const refresh=!!window.__psFieldVisibilityNeedsTableRefresh;
 window.__psFieldVisibilityNeedsTableRefresh=false;
 closeModal();
 if(refresh)main();
};
function psApplyFieldVisibilityImmediately(){
 // Toggle already-rendered columns in place. Only a first-time reveal of a column
 // absent from this table falls back to a local render; no data/API reload is needed.
 window.__psFieldVisibilityNeedsTableRefresh=false;
 const root=document.querySelector('#ps-main .ps-scheme-view');
 if(!psApplyTableColumnVisibility(root)){
  state._psUseCachedView=false;
  main();
 }
 psUpdateFieldVisibilityUI();
}
window.psSetFieldVisibility=function(id,visible){
 const key=String(id||'');
 const field=state.fields.find(item=>String(item.id)===key);
 const systemColumn=PS_SYSTEM_COLUMNS.find(item=>item.key===key);
 if((!field&&!systemColumn)||!state.schemeId)return;
 const hidden=psGetHiddenFieldIds(state.schemeId,state.fields);
 if(visible)hidden.delete(key);else hidden.add(key);
 psSaveHiddenFieldIds(state.schemeId,Array.from(hidden));
 psApplyFieldVisibilityImmediately();
};
window.psShowAllFields=function(){
 if(!state.schemeId)return;
 psSaveHiddenFieldIds(state.schemeId,[]);
 psApplyFieldVisibilityImmediately();
};
window.psSetFreezeField=async function(value){
 if(!state.scheme||state.freezeSaving)return;
 const next=String(value||'none');
 if(!psFreezeColumnOptions().some(option=>option.key===next&&!option.hidden))return;
 const schemeId=state.schemeId;
 const previous=psCurrentFreezeFieldKey();
 state.freezeSaving=true;
 const select=document.getElementById('ps-freeze-field');
 if(select)select.disabled=true;
 try{
  const updated=await api('/api/price-system/schemes/'+encodeURIComponent(schemeId),'PUT',{freeze_field_key:next});
  if(state.schemeId!==schemeId)return;
  state.scheme=Object.assign({},state.scheme,updated||{},{freeze_field_key:next});
  state.schemes=state.schemes.map(item=>item.id===schemeId?Object.assign({},item,state.scheme):item);
  const root=document.getElementById('ps-main');
  if(root)psApplyFrozenColumns(root);
  if(typeof showToast==='function')showToast(tr('freezeSaved'),'success');
 }catch(e){
  const current=document.getElementById('ps-freeze-field');
  if(current)current.value=previous;
  err(e);
 }finally{
  state.freezeSaving=false;
  const current=document.getElementById('ps-freeze-field');
  if(current)current.disabled=false;
 }
};
window.psFieldMoveByKeyboard=function(e,id){
 const key=String(e&&e.key||'');
 if(key!=='ArrowUp'&&key!=='ArrowDown')return;
 if(e.preventDefault)e.preventDefault();
 if(state.orderSaving)return;
 const from=state.fields.findIndex(field=>String(field.id)===String(id));
 if(from<0)return;
 const to=from+(key==='ArrowUp'?-1:1);
 if(to<0||to>=state.fields.length)return;
 const next=state.fields.slice();
 const moved=next.splice(from,1)[0];
 next.splice(to,0,moved);
 window.psPersistFieldOrder(next);
};
window.psFieldDragStart=function(e,id){
 if(state.orderSaving){e.preventDefault();return;}
 state.draggingFieldId=String(id||'');
 if(e.dataTransfer){e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',state.draggingFieldId);}
 const row=e.target&&e.target.closest?e.target.closest('.ps-field-row'):null;if(row)row.classList.add('is-dragging');
};
window.psFieldDragOver=function(e,row){
 if(!state.draggingFieldId||state.orderSaving)return;
 e.preventDefault();if(e.dataTransfer)e.dataTransfer.dropEffect='move';
 document.querySelectorAll('#modal-content.modal-price-fields .ps-field-row.is-drag-over').forEach(x=>x.classList.remove('is-drag-over'));
 if(row&&row.getAttribute('data-field-id')!==state.draggingFieldId)row.classList.add('is-drag-over');
};
window.psFieldDragLeave=function(e,row){if(row&&(!e.relatedTarget||!row.contains(e.relatedTarget)))row.classList.remove('is-drag-over');};
window.psFieldDragEnd=function(){
 state.draggingFieldId='';
 document.querySelectorAll('#modal-content.modal-price-fields .ps-field-row').forEach(x=>x.classList.remove('is-dragging','is-drag-over'));
};
window.psFieldDrop=function(e,row){
 e.preventDefault();if(state.orderSaving||!state.draggingFieldId||!row)return;
 const from=state.fields.findIndex(f=>String(f.id)===state.draggingFieldId),target=state.fields.findIndex(f=>String(f.id)===String(row.getAttribute('data-field-id')));
 if(from<0||target<0){window.psFieldDragEnd();return;}
 const rect=row.getBoundingClientRect(),after=e.clientY>rect.top+rect.height/2;
 let insertAt=target+(after?1:0);if(from<insertAt)insertAt--;
 const next=state.fields.slice(),moved=next.splice(from,1)[0];next.splice(Math.max(0,Math.min(insertAt,next.length)),0,moved);
 window.psFieldDragEnd();if(next.every((f,i)=>f.id===state.fields[i].id))return;
 window.psPersistFieldOrder(next);
};
function psUpdateFieldOrderManagerUI(){
 const modal=document.querySelector('#modal-content.modal-price-fields');
 if(!modal)return;
 const lists=modal.querySelectorAll('.ps-field-list');
 const feeList=lists&&lists[1];
 if(feeList){
  const rows=new Map(Array.from(feeList.querySelectorAll(':scope > .ps-field-row')).map(row=>[String(row.getAttribute('data-field-id')||''),row]));
  state.fields.forEach(field=>{const row=rows.get(String(field.id));if(row)feeList.appendChild(row);});
 }
 const hint=modal.querySelector('.ps-fields-hint');
 if(hint)hint.textContent=state.orderSaving?tr('savingOrder'):tr('fieldOrderHint');
 modal.querySelectorAll('.ps-drag-handle[draggable]').forEach(handle=>handle.setAttribute('draggable',state.orderSaving?'false':'true'));
 modal.querySelectorAll('.ps-field-visibility-input').forEach(input=>{input.disabled=!!state.orderSaving;});
 ['#ps-fields-show-all','.ps-fields-copy','.ps-fields-add'].forEach(selector=>{const control=modal.querySelector(selector);if(control)control.disabled=!!state.orderSaving||(selector==='#ps-fields-show-all'&&!psGetHiddenFieldIds(state.schemeId,state.fields).size)||(selector==='.ps-fields-copy'&&!state.schemes.some(item=>String(item.id)!==String(state.schemeId)));});
}
window.psPersistFieldOrder=async function(next){
 if(state.orderSaving)return;
 const previous=state.fields.slice(),previousTableRefresh=!!window.__psFieldVisibilityNeedsTableRefresh;
 const schemeId=String(state.schemeId||'');if(!schemeId)return;
 state.orderSaving=true;
 state.fields=next.map((f,i)=>Object.assign({},f,{sort_order:(i+1)*10}));
 psUpdateFieldOrderManagerUI();
 try{
  await api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields/order','PUT',{field_ids:state.fields.map(f=>f.id)});
  if(String(state.schemeId||'')!==schemeId){state.orderSaving=false;return;}
  state.orderSaving=false;
  // Reorder existing field rows in place; defer the expensive SKU table rebuild until the manager closes.
  if(document.querySelector('#modal-content.modal-price-fields')){
   window.__psFieldVisibilityNeedsTableRefresh=true;
   psUpdateFieldOrderManagerUI();
  }else{
   window.__psFieldVisibilityNeedsTableRefresh=false;
   main();
  }
  if(typeof showToast==='function')showToast(tr('orderSaved'),'success');
 }catch(e){
  if(String(state.schemeId||'')===schemeId){
   state.fields=previous;state.orderSaving=false;
   window.__psFieldVisibilityNeedsTableRefresh=previousTableRefresh;
   psUpdateFieldOrderManagerUI();
  }
  err(e);
 }finally{
  if(String(state.schemeId||'')===schemeId){state.orderSaving=false;psUpdateFieldOrderManagerUI();}
 }
};
const FORMULA_BASE_FIELDS=[
 {key:'purchase_price_rmb',label:'skuMasterPurchasePriceRmb'},
 {key:'purchase_price_usd',label:'skuMasterPurchasePriceUsd'},
 {key:'standard_purchase_price',label:'standardPurchasePrice'},
 {key:'reference_customs_rate',label:'customsRate'},
 {key:'landing_cost',label:'latestConfirmedWac'},
 {key:'projected_wac',label:'projectedWac'},
 {key:'stock_qty',label:'stock'},
 {key:'exchange_rate',label:'liveExchangeRate'}
];
function priceFieldDisplayName(field){return String(field&&field.field_name||'');}
function formulaTokenLabel(token){
 const builtin=FORMULA_BASE_FIELDS.find(x=>x.key===token);
 if(builtin)return tr(builtin.label);
 if(token==='srp')return 'SRP';
 const field=state.fields.find(x=>x.field_key===token);
 return field?priceFieldDisplayName(field):token;
}
function formatExchangeRate(value){
 const n=Number(value);return Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:2}):'—';
}
function formulaExchangeRateLabel(meta){
 if(!meta)return '';
 if(meta.mixed&&(!Array.isArray(meta.rates)||!meta.rates.length))return tr('multipleFxRates');
 const rates=Array.isArray(meta.rates)&&meta.rates.length?meta.rates:[meta];
 const labels=rates.map(item=>{
  const from=String(item.from_currency||'').trim().toUpperCase().replace(/^CNY$/,'RMB');
  const to=String(item.to_currency||'').trim().toUpperCase().replace(/^CNY$/,'RMB');
  if(from&&to&&from===to)return '';
  const pair=[from,to].filter(Boolean).join(' → ');
  const value=Number(item.rate);
  if(!Number.isFinite(value))return '';
  return pair?pair+' '+formatExchangeRate(value):formatExchangeRate(value);
 }).filter(Boolean);
 return labels.join(' · ')||(meta.mixed?tr('multipleFxRates'):'');
}
function psUpdateFormulaFxPanel(fieldKey,meta,showEmpty){
 if(!meta&&!showEmpty)return;
 window.__psFormulaFxPreview=window.__psFormulaFxPreview||{};
 if(meta)window.__psFormulaFxPreview[fieldKey||'']=meta;
 const host=document.getElementById('ps-formula-rules-list');if(!host)return;
 let panel=document.getElementById('ps-formula-fx-panel');
 if(!panel){panel=document.createElement('div');panel.id='ps-formula-fx-panel';panel.className='ps-formula-fx-info';host.appendChild(panel);}
 panel.innerHTML='<div><strong>'+tr('currentExchangeRate')+'：'+esc(formulaExchangeRateLabel(meta))+'</strong></div><div class="ps-editor-help">'+tr('formulaFxNote')+'</div>';
}
function formulaDisplayExpression(expression){
 let result=String(expression||'');
 [
  ['采购价 RMB','skuMasterPurchasePriceRmb'],['Purchase Price RMB','skuMasterPurchasePriceRmb'],['Harga Beli RMB','skuMasterPurchasePriceRmb'],
  ['采购价 USD','skuMasterPurchasePriceUsd'],['Purchase Price USD','skuMasterPurchasePriceUsd'],['Harga Beli USD','skuMasterPurchasePriceUsd'],
  ['系统 Landing Cost','latestConfirmedWac'],['System Landing Cost','latestConfirmedWac'],['Landing Cost Sistem','latestConfirmedWac']
 ].forEach(([legacy,label])=>{result=result.split(legacy).join(tr(label));});
 const tokens=FORMULA_BASE_FIELDS.map(x=>[x.key,tr(x.label)]).concat(state.fields.map(x=>[x.field_key,priceFieldDisplayName(x)||x.field_key]),[['srp','SRP']]);
 tokens.sort((a,b)=>b[0].length-a[0].length);
 tokens.forEach(([key,label])=>{
  if(key&&key!==label)result=result.replace(new RegExp('(^|[^A-Za-z0-9_])'+key+'(?=$|[^A-Za-z0-9_])','g'),'$1'+label);
 });
 return result;
}
function formulaCleanText(value){
 return String(value==null?'':value)
  .replace(/\u00a0/g,' ')
  .replace(/[\u200B-\u200F\u2060\uFEFF]/g,'')
  .replace(/[，]/g,',');
}
function formulaNormalizeToKeys(expression,excludeKey){
 let result=formulaCleanText(expression);
 const aliases=[
  ['SKU主数据采购价 RMB','purchase_price_rmb'],['SKU Master Purchase Price RMB','purchase_price_rmb'],['Harga Beli Master SKU RMB','purchase_price_rmb'],['采购价 RMB','purchase_price_rmb'],['Purchase Price RMB','purchase_price_rmb'],['Harga Beli RMB','purchase_price_rmb'],
  ['SKU主数据采购价 USD','purchase_price_usd'],['SKU Master Purchase Price USD','purchase_price_usd'],['Harga Beli Master SKU USD','purchase_price_usd'],['采购价 USD','purchase_price_usd'],['Purchase Price USD','purchase_price_usd'],['Harga Beli USD','purchase_price_usd'],
  ['标准采购价','standard_purchase_price'],['Standard Purchase Price','standard_purchase_price'],['Harga Beli Standar','standard_purchase_price'],
  ['参考关税税率','reference_customs_rate'],['Reference Customs Rate','reference_customs_rate'],['Tarif Bea Cukai Referensi','reference_customs_rate'],
  ['最新确认 WAC','landing_cost'],['Latest Confirmed WAC','landing_cost'],['WAC Terkonfirmasi Terbaru','landing_cost'],['系统 Landing Cost','landing_cost'],['System Landing Cost','landing_cost'],['Landing Cost Sistem','landing_cost'],
  ['库存数量','stock_qty'],['Stock Qty','stock_qty'],['Jumlah Stok','stock_qty'],
  ['实时汇率','exchange_rate'],['Live Exchange Rate','exchange_rate'],['Kurs Real-Time','exchange_rate'],['SRP','srp']
 ];
 (state.fields||[]).forEach(field=>{
  if(field&&field.field_key&&field.field_name&&field.field_key!==excludeKey)aliases.push([String(field.field_name),String(field.field_key)]);
 });
 aliases.sort((a,b)=>b[0].length-a[0].length);
 aliases.forEach(([label,key])=>{
  if(!label||!key||label===key)return;
  const escaped=label.replace(/[.*+?^$()|[\]\\]/g,'\\function formulaBuilderHtml(field){').replace(/{/g,'\\{').replace(/}/g,'\\}');
  result=result.replace(new RegExp('(^|[^A-Za-z0-9_])'+escaped+'(?=$|[^A-Za-z0-9_])','gi'),'$1'+key);
 });
 return result;
}
function formulaTokenDefinitions(excludeKey){
 const definitions=FORMULA_BASE_FIELDS.map(item=>({key:item.key,label:tr(item.label)}));
 definitions.push({key:'srp',label:'SRP'});
 (state.fields||[]).forEach(field=>{
  const key=String(field&&field.field_key||'').trim();
  if(!key||key===excludeKey||key==='srp'||field.is_builtin_srp)return;
  if(!definitions.some(item=>item.key===key))definitions.push({key,label:priceFieldDisplayName(field)||key});
 });
 return definitions;
}
function formulaFieldTokenHtml(key,label,missing){
 const missingAttr=missing?' data-formula-missing="true" data-formula-raw="'+esc(label)+'"':'';
 const missingClass=missing?' is-missing':'';
 const title=missing?tr('formulaMissingField'):'';
 return '<span class="ps-formula-field-token'+missingClass+'" contenteditable="false" data-formula-token="'+esc(key)+'"'+missingAttr+' title="'+esc(title)+'"><span class="ps-formula-field-token-label">'+esc(label)+'</span><button type="button" class="ps-formula-field-token-remove" tabindex="-1" aria-label="'+esc(tr('delete'))+'" onclick="psRemoveFormulaToken(this,event)">×</button></span>';
}
function formulaMissingReferences(expression,excludeKey){
 const source=formulaNormalizeToKeys(expression,excludeKey);
 const labels=new Set(formulaTokenDefinitions(excludeKey).map(item=>item.key));
 const parts=source.split(/([+\-*/(),])/);
 const missing=[];
 parts.forEach((part,index)=>{
  let core=String(part||'').trim();
  if(core.startsWith('='))core=core.slice(1).trim();
  if(!core||labels.has(core)||/^(?:\d+(?:\.\d*)?|\.\d+)%?$/.test(core))return;
  if(/^(?:MIN|MAX)$/i.test(core)&&parts[index+1]==='(')return;
  if(/^[A-Za-z_][A-Za-z0-9_]*$/.test(core)&&parts[index+1]==='(')return;
  if(/[A-Za-z_\u0080-\uFFFF]/.test(core)&&!missing.includes(core))missing.push(core);
 });
 return missing;
}
function formulaEditorHtml(expression,excludeKey){
 const source=formulaNormalizeToKeys(expression,excludeKey);
 const labels=new Map(formulaTokenDefinitions(excludeKey).map(item=>[item.key,item.label]));
 const parts=source.split(/([+\-*/(),])/);
 return parts.map((part,index)=>{
  if(/^[+\-*/(),]$/.test(part))return esc(part);
  const leading=(part.match(/^\s*/)||[''])[0];
  const trailing=(part.match(/\s*$/)||[''])[0];
  let core=part.slice(leading.length,part.length-trailing.length);
  let prefix='';
  if(core.startsWith('=')){prefix='=';core=core.slice(1).trimStart();}
  if(!core)return esc(part);
  if(labels.has(core))return esc(leading+prefix)+formulaFieldTokenHtml(core,labels.get(core))+esc(trailing);
  if(/^(?:\d+(?:\.\d*)?|\.\d+)%?$/.test(core))return esc(part);
  if(/^(?:MIN|MAX)$/i.test(core)&&parts[index+1]==='(')return esc(part);
  if(/^[A-Za-z_][A-Za-z0-9_]*$/.test(core)&&parts[index+1]==='(')return esc(part);
  if(/[A-Za-z_\u0080-\uFFFF]/.test(core))return esc(leading+prefix)+formulaFieldTokenHtml('__missing__',core,true)+esc(trailing);
  return esc(part);
 }).join('');
}
function formulaEditorSerialize(editor){
 if(!editor)return '';
 function read(node){
  if(node.nodeType===3)return node.nodeValue||'';
  if(node.nodeType!==1)return '';
  if(node.classList&&node.classList.contains('ps-formula-field-token'))return node.getAttribute('data-formula-missing')==='true'?String(node.getAttribute('data-formula-raw')||''):String(node.getAttribute('data-formula-token')||'');
  if(node.tagName==='BR')return '\n';
  return Array.from(node.childNodes||[]).map(read).join('');
 }
 return formulaCleanText(Array.from(editor.childNodes||[]).map(read).join(''));
}
window.psCaptureFormulaRange=function(editor){
 if(!editor)return;
 window.__psFormulaTargetInput=editor;
 const selection=window.getSelection&&window.getSelection();
 if(!selection||!selection.rangeCount)return;
 const range=selection.getRangeAt(0);
 if(editor.contains(range.commonAncestorContainer))window.__psFormulaTargetRange=range.cloneRange();
};
window.psFormulaEditorKeydown=function(event,editor){
 if(!event||!editor)return;
 if(event.key==='Enter'){event.preventDefault();return;}
 if(event.key!=='Backspace'&&event.key!=='Delete')return;
 const selection=window.getSelection&&window.getSelection();
 if(!selection||!selection.isCollapsed||!selection.rangeCount)return;
 const node=selection.anchorNode,offset=selection.anchorOffset;
 let adjacent=null;
 if(node===editor)adjacent=event.key==='Backspace'?node.childNodes[offset-1]:node.childNodes[offset];
 else if(node&&node.nodeType===3){
  if(event.key==='Backspace'&&offset===0)adjacent=node.previousSibling;
  if(event.key==='Delete'&&offset===(node.nodeValue||'').length)adjacent=node.nextSibling;
 }else if(node&&node.nodeType===1){
  adjacent=event.key==='Backspace'?node.childNodes[offset-1]:node.childNodes[offset];
 }
 if(adjacent&&adjacent.classList&&adjacent.classList.contains('ps-formula-field-token')){
  event.preventDefault();
  adjacent.remove();
  window.psFormulaRuleChanged(Number(editor.getAttribute('data-rule-index')),editor);
  window.psCaptureFormulaRange(editor);
 }
};
window.psRemoveFormulaToken=function(button,event){
 if(event){event.preventDefault();event.stopPropagation();}
 const chip=button&&button.closest?button.closest('.ps-formula-field-token'):null;
 if(!chip)return;
 const editor=chip.closest('.ps-formula-rule-input');
 const previous=chip.previousSibling,next=chip.nextSibling;
 chip.remove();
 if(editor){
  editor.focus();
  const range=document.createRange();
  if(previous&&previous.parentNode===editor&&previous.nodeType===3)range.setStart(previous,previous.nodeValue.length);
  else if(next&&next.parentNode===editor&&next.nodeType===3)range.setStart(next,0);
  else{range.selectNodeContents(editor);range.collapse(false);}
  range.collapse(true);
  const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  window.psFormulaRuleChanged(Number(editor.getAttribute('data-rule-index')),editor);
  window.psCaptureFormulaRange(editor);
 }
}
function formulaBuilderHtml(field){
 const excluded=field&&field.field_key||'';
 const baseKeys=new Set(FORMULA_BASE_FIELDS.map(x=>x.key));
 const base=FORMULA_BASE_FIELDS.map(x=>"<button type=\"button\" class=\"ps-formula-token\" onclick=\"psInsertFormulaToken('"+x.key+"')\">"+tr(x.label)+"</button>").join('');
 const customFields=state.fields.filter(x=>x.field_key!==excluded&&x.field_key!=='srp'&&!x.is_builtin_srp&&!baseKeys.has(x.field_key)&&x.field_key!=='inventory_qty'&&Number(x.sync_wac||0)!==1);
 const custom=customFields.length?customFields.map(x=>"<button type=\"button\" class=\"ps-formula-token\" title=\""+esc(priceFieldDisplayName(x))+"\" onclick=\"psInsertFormulaToken('"+esc(x.field_key)+"')\">"+esc(priceFieldDisplayName(x))+"</button>").join(''):'<span class="ps-formula-empty">'+tr('formulaNoFeeFields')+'</span>';
 const price=excluded==='srp'?'':"<button type=\"button\" class=\"ps-formula-token\" onclick=\"psInsertFormulaToken('srp')\">SRP</button>";
 const functions=['MIN','MAX','ROUND'].map(x=>"<button type=\"button\" class=\"ps-formula-token\" onclick=\"psInsertFormulaToken('"+x+"')\">"+x+"( )</button>").join('');
 const operators=['+','-','*','/','(',')','%'].map(x=>"<button type=\"button\" class=\"ps-formula-token\" onclick=\"psInsertFormulaToken('"+x+"')\">"+(x==='*'?'×':(x==='/'?'÷':x))+"</button>").join('');
 return '<div class="ps-formula-palette"><div><div class="ps-formula-palette-title">'+tr('formulaBaseFields')+'</div><div class="ps-formula-chips">'+base+'</div></div><div><div class="ps-formula-palette-title">'+tr('formulaFeeFields')+'</div><div class="ps-formula-chips">'+custom+'</div></div>'+(price?'<div><div class="ps-formula-palette-title">'+tr('formulaPriceFields')+'</div><div class="ps-formula-chips">'+price+'</div></div>':'')+'<div><div class="ps-formula-palette-title">'+tr('formulaFunctions')+'</div><div class="ps-formula-chips ps-formula-functions">'+functions+'</div></div><div><div class="ps-formula-palette-title">'+tr('formulaOperators')+'</div><div class="ps-formula-chips ps-formula-operators">'+operators+'</div></div></div>';
}
window.psInsertFormulaToken=function(token){
 const active=document.activeElement;
 const isRuleInput=el=>el&&el.classList&&(el.classList.contains('ps-category-formula-input')||el.classList.contains('ps-formula-rule-input'));
 if(isRuleInput(active)){window.__psFormulaTargetInput=active;if(active.isContentEditable)window.psCaptureFormulaRange(active);}
 const remembered=window.__psFormulaTargetInput;
 const input=isRuleInput(active)?active:(remembered&&document.contains(remembered)?remembered:document.getElementById('ps-field-formula'));
 if(!input)return;
 const operator=['+','-','*','/'].includes(token);
 const isFunction=['MIN','MAX','ROUND'].includes(token);
 const displayToken=(operator||isFunction||['%','(',')'].includes(token))?token:formulaTokenLabel(token);
 const text=isFunction?token+'(':(token==='%'?'%':(operator?' '+token+' ':(token==='('? '(': (token===')'?')':' '+displayToken+' '))));
 if(input.isContentEditable){
  const excludeKey=document.getElementById('ps-field-key')?.value.trim().toLowerCase()||'';
  const fieldToken=formulaTokenDefinitions(excludeKey).find(item=>item.key===token);
  let range=null;
  const saved=window.__psFormulaTargetRange;
  if(saved&&input.contains(saved.commonAncestorContainer))range=saved.cloneRange();
  if(!range){
   range=document.createRange();range.selectNodeContents(input);range.collapse(false);
  }
  range.deleteContents();
  const nodes=[];
  if(fieldToken){
   nodes.push(document.createTextNode(' '));
   const holder=document.createElement('span');
   holder.innerHTML=formulaFieldTokenHtml(fieldToken.key,fieldToken.label);
   nodes.push(holder.firstChild);
   nodes.push(document.createTextNode(' '));
  }else{
   nodes.push(document.createTextNode(text));
  }
  const fragment=document.createDocumentFragment();
  nodes.forEach(node=>fragment.appendChild(node));
  const last=nodes[nodes.length-1];
  range.insertNode(fragment);
  range.setStartAfter(last);range.collapse(true);
  const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
  input.focus();
  window.psCaptureFormulaRange(input);
  window.psFormulaRuleChanged(Number(input.getAttribute('data-rule-index')),input);
  return;
 }
 const start=Number.isInteger(input.selectionStart)?input.selectionStart:input.value.length;
 const end=Number.isInteger(input.selectionEnd)?input.selectionEnd:start;
 input.value=input.value.slice(0,start)+text+input.value.slice(end);
 const caret=start+text.length;input.focus();input.setSelectionRange(caret,caret);
 if(input.classList.contains('ps-formula-rule-input'))window.psFormulaRuleChanged(Number(input.getAttribute('data-rule-index')),input);
 else window.psFormulaInputChanged();
};
window.psFormulaInputChanged=function(){
 const input=document.getElementById('ps-field-formula'),type=document.getElementById('ps-field-type');
 const preview=document.getElementById('ps-formula-preview');
 if(input&&type&&input.value.trim()){type.value='formula';window.psToggleFormula();}
 if(window.__psFormulaPreviewTimer)clearTimeout(window.__psFormulaPreviewTimer);
 const seq=(Number(window.__psFormulaPreviewSeq)||0)+1;window.__psFormulaPreviewSeq=seq;
 if(!preview)return;
 if(!input||!input.value.trim()){
  preview.innerHTML='<div class="ps-formula-preview-meta">'+tr('formulaPreviewEmpty')+'</div>';
  return;
 }
 preview.innerHTML='<div class="ps-formula-preview-meta">'+tr('formulaPreviewHint')+'</div>';
 window.__psFormulaPreviewTimer=setTimeout(function(){window.__psFormulaPreviewTimer=null;window.psRunFormulaPreview(seq);},300);
};
function formulaPreviewRowValue(row,key){
 const context=row&&row.formula_context||{},values=row&&row.values||{};
 if(key==='srp')return row&&row.srp!=null?row.srp:(context.srp!=null?context.srp:values.srp);
 if(key==='landing_cost')return Object.prototype.hasOwnProperty.call(context,'landing_cost')?context.landing_cost:(row&&row.landing_cost?row.landing_cost.value:null);
 if(key==='projected_wac')return Object.prototype.hasOwnProperty.call(context,'projected_wac')?context.projected_wac:(row?row.projected_wac:null);
 if(Object.prototype.hasOwnProperty.call(context,key))return context[key];
 return values[key];
}
function formulaPreviewRow(expression,excludeKey,category){
 const source=formulaNormalizeToKeys(String(expression||''),excludeKey);
 const requiredVariables=Array.from(new Set((source.match(/[A-Za-z_][A-Za-z0-9_]*/g)||[])
  .filter(key=>!['MIN','MAX','ROUND'].includes(key.toUpperCase())&&key!==excludeKey)));
 const candidates=state.rows.filter(row=>!category||String(row.category||'').trim()===String(category).trim());
 // Use a real SKU that has every required input; the first row may be missing SRP or a referenced formula value.
 const usable=candidates.find(row=>requiredVariables.every(key=>{
  if(key==='exchange_rate')return true; // The preview endpoint resolves the live rate itself.
  if(row&&row.formula_errors&&row.formula_errors[key])return false;
  const value=formulaPreviewRowValue(row,key);
  return value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value));
 }));
 return usable||candidates[0]||null;
}
function formulaPreviewIsGatewayError(error){
 const status=Number(error&&error.status||0),message=String(error&&error.message||error||'');
 return [502,503,504].includes(status)||/HTTP\s+(502|503|504)\b/.test(message);
}
async function formulaPreviewRequest(url,body){
 try{return await api(url,'POST',body);}
 catch(error){
  if(!formulaPreviewIsGatewayError(error))throw error;
  // Render may briefly return an edge 502 during upstream handoff; retry a preview request once only.
  await new Promise(resolve=>setTimeout(resolve,650));
  return await api(url,'POST',body);
 }
}
window.psRunFormulaPreview=async function(seq){
 const input=document.getElementById('ps-field-formula'),preview=document.getElementById('ps-formula-preview');
 if(!input||!preview||!input.value.trim()||seq!==window.__psFormulaPreviewSeq)return;
 const fieldKey=document.getElementById('ps-field-key')?.value.trim().toLowerCase()||'';
 const row=formulaPreviewRow(input.value.trim(),fieldKey)||null;
 const variables=Object.assign({},row&&row.formula_context||{},row&&row.values||{});
 if(row&&row.srp!=null)variables.srp=Number(row.srp);
 if(fieldKey)delete variables[fieldKey];
 try{
  const result=await formulaPreviewRequest('/api/price-system/schemes/'+encodeURIComponent(state.schemeId)+'/formula/preview',{
   formula:input.value.trim(),exclude_key:fieldKey,variables,sku_code:row&&row.sku_code||'',value_currencies:row&&row.value_currencies||{}
  });
  if(seq!==window.__psFormulaPreviewSeq||document.getElementById('ps-formula-preview')!==preview)return;
  if(result.exchange_rate_meta)psUpdateFormulaFxPanel(fieldKey,result.exchange_rate_meta,true);
  const money=state.scheme&&state.scheme.currency?esc(state.scheme.currency)+' ':'';
  const sample=row?row.sku_code:tr('formulaPreviewNoSku');
  const fxLine=result.exchange_rate_meta?'<div class="ps-formula-preview-meta">'+tr('currentExchangeRate')+'：'+esc(formulaExchangeRateLabel(result.exchange_rate_meta))+'</div>':'';
  preview.innerHTML='<div class="ps-formula-preview-head"><span class="ps-formula-preview-ok">'+tr('formulaPreviewValid')+'</span><strong class="ps-formula-preview-result">'+tr('formulaPreviewResult')+'：'+money+fmt(result.result)+'</strong></div><div class="ps-formula-preview-meta">'+tr('formulaPreviewSample')+'：'+esc(sample)+'</div>'+fxLine;
 }catch(e){
  if(seq!==window.__psFormulaPreviewSeq||document.getElementById('ps-formula-preview')!==preview)return;
  const message=e&&e.message?e.message:String(e||'');
  preview.innerHTML='<div class="ps-formula-preview-error">'+tr('formulaPreviewError')+'：'+esc(message)+'</div>';
 }
};
function collectFieldEditorValues(){
 const field_name=document.getElementById('ps-field-name')?.value.trim()||'';
 const field_key=document.getElementById('ps-field-key')?.value.trim().toLowerCase()||'';
 const unit=document.getElementById('ps-field-unit')?.value.trim()||'';
 const display_format=document.getElementById('ps-field-display-format')?.value||'auto';
 const decimalPlacesInput=document.getElementById('ps-field-decimal-places')?.value;
 const decimal_places=Math.max(0,Math.min(6,Math.round(decimalPlacesInput==null||decimalPlacesInput===''?2:Number(decimalPlacesInput))));
 const formula=document.getElementById('ps-field-formula')?.value.trim()||'';
 const sync_wac=!!document.getElementById('ps-field-sync-wac')?.checked;
 const sync_quotation=!!document.getElementById('ps-field-sync-quotation')?.checked;
 const source_scheme_id=document.getElementById('ps-reference-scheme')?.value||'';
 const source_field_key=document.getElementById('ps-reference-field')?.value||'';
 const checked=Array.from(document.querySelectorAll('.ps-cat-check:checked')).map(x=>x.value);
 const total=document.querySelectorAll('.ps-cat-check').length;
 let field_type=document.getElementById('ps-field-type')?.value||'amount';
 const formula_rules={};
 if(field_type==='formula'){
  const used=new Map();
  (window.__psFormulaRulesDraft||[]).forEach((rule,index)=>{
   const expression=String(rule.formula||'').trim(),categories=Array.isArray(rule.categories)?rule.categories:[];
   if(!expression&&!categories.length)return;
   if(!expression||!categories.length)throw new Error(tr('formulaRuleIncomplete'));
   categories.forEach(category=>{
    if(used.has(category))throw new Error(tr('formulaCategoryDuplicate'));
    used.set(category,index);formula_rules[category]=expression;
   });
  });
 }
 const applicable_categories=field_type==='formula'?[]:((!checked.length||checked.length===total)?[]:checked);
 return {field_name,field_key,unit,display_format,decimal_places,formula:'',formula_rules,sync_wac:field_type==='reference'?false:sync_wac,sync_quotation:field_type==='reference'?false:sync_quotation,source_scheme_id:field_type==='reference'?source_scheme_id:'',source_field_key:field_type==='reference'?source_field_key:'',applicable_categories,field_type};
}
window.psSelectAllCategories=function(){
 const checks=Array.from(document.querySelectorAll('.ps-cat-check'));
 if(!checks.length)return;
 const selectAll=!checks.every(x=>x.checked);
 checks.forEach(x=>{x.checked=selectAll;});
 window.psUpdateCategorySelectAll();
};
function formulaRuleDraftsFromMap(map,legacyFormula,legacyCategories,categoryList){
 const grouped=[];
 Object.keys(map||{}).forEach(category=>{
  const expression=String(map[category]||'').trim();if(!expression)return;
  let rule=grouped.find(x=>x.formula===expression);
  if(!rule){rule={formula:expression,categories:[]};grouped.push(rule);}
  if(!rule.categories.includes(category))rule.categories.push(category);
 });
 if(!grouped.length&&String(legacyFormula||'').trim()){
  const categories=legacyCategories&&legacyCategories.length?legacyCategories:categoryList;
  if(categories.length)grouped.push({formula:String(legacyFormula).trim(),categories:categories.slice()});
 }
 return grouped;
}
window.psRenderFormulaRules=function(){
 const host=document.getElementById('ps-formula-rules-list');if(!host)return;
 // Replacing the rule list detaches its contenteditable nodes and saved ranges.
 if(window.__psFormulaTargetInput&&host.contains(window.__psFormulaTargetInput)){
  window.__psFormulaTargetInput=null;window.__psFormulaTargetRange=null;
 }
 const rules=window.__psFormulaRulesDraft||[],all=window.__psFormulaCategoryList||[];
 const fieldKey=document.getElementById('ps-field-key')?.value.trim().toLowerCase()||'';
 host.innerHTML=rules.map((rule,index)=>{
  const assigned=new Set();rules.forEach((other,otherIndex)=>{if(otherIndex!==index)(other.categories||[]).forEach(c=>assigned.add(c));});
  const selected=new Set(rule.categories||[]);
  const categories=all.map(category=>{
   const disabled=assigned.has(category),checked=selected.has(category);
   return '<label class="ps-rule-category-option '+(disabled?'is-disabled':'')+'"><input type="checkbox" value="'+esc(category)+'" '+(checked?'checked ':'')+(disabled?'disabled ':'')+'onchange="psSetRuleCategory('+index+',this.value,this.checked)"><span>'+esc(psCategoryDisplayName(category))+'</span></label>';
  }).join('');
  const chips=(rule.categories||[]).map(category=>'<button type="button" class="ps-rule-category-chip" data-category="'+esc(category)+'" onclick="psRemoveRuleCategory('+index+',this.dataset.category)">'+esc(psCategoryDisplayName(category))+' <span>×</span></button>').join('');
  const count=(rule.categories||[]).length,formula=String(rule.formula||'');
  return '<article class="ps-formula-rule-card" data-rule-index="'+index+'"><div class="ps-formula-rule-top"><strong>'+tr('formulaRuleLabel')+' '+(index+1)+'</strong><div><button type="button" class="ps-field-action" onclick="psCopyFormulaRule('+index+')">'+tr('copyFormulaRule')+'</button><button type="button" class="ps-field-action danger" onclick="psDeleteFormulaRule('+index+')">'+tr('delete')+'</button></div></div><div class="ps-formula-rule-grid"><section class="ps-formula-rule-editor"><div class="ps-formula-rule-section-head"><strong>'+tr('formulaText')+'</strong><button type="button" class="ps-field-action" onclick="psPreviewFormulaRule('+index+')">'+tr('previewCategoryFormula')+'</button></div><div class="ps-formula-rule-input" contenteditable="true" role="textbox" aria-multiline="true" data-rule-index="'+index+'" data-placeholder="'+esc(tr('formulaEnterHint'))+'" onfocus="psCaptureFormulaRange(this)" onkeyup="psCaptureFormulaRange(this)" onmouseup="psCaptureFormulaRange(this)" oninput="psFormulaRuleChanged('+index+',this);psCaptureFormulaRange(this)" onkeydown="psFormulaEditorKeydown(event,this)">'+formulaEditorHtml(formula,fieldKey)+'</div><div class="ps-formula-rule-preview" id="ps-formula-rule-preview-'+index+'">'+tr('formulaEnterHint')+'</div></section><section class="ps-formula-rule-categories"><strong>'+tr('formulaApplyCategories')+'</strong><div class="ps-editor-help">'+tr('formulaApplyCategoriesHint')+'</div><input class="ps-rule-category-search" type="search" placeholder="'+tr('searchCategories')+'" oninput="psFilterRuleCategories('+index+',this.value)"><div class="ps-rule-category-toolbar"><button type="button" onclick="psSelectAllRuleCategories('+index+')">'+tr('selectAllCategories')+'</button><button type="button" onclick="psClearRuleCategories('+index+')">'+tr('clearCategories')+'</button><span>'+tr('selectedCount')+' '+count+' / '+all.length+'</span></div><div class="ps-rule-category-list" id="ps-rule-category-list-'+index+'">'+(categories||'<span class="ps-editor-help">'+tr('noProductCategories')+'</span>')+'</div></section></div><div class="ps-formula-rule-summary"><strong>'+tr('selectedCategories')+'（'+count+'）</strong><div class="ps-formula-rule-chips">'+(chips||'<span class="ps-editor-help">'+tr('chooseFormulaCategories')+'</span>')+'</div><span class="ps-formula-rule-summary-note">'+(count?tr('formulaAppliedToCategories')+' '+count+' '+tr('category'):'')+'</span></div></article>';
 }).join('')||'<div class="ps-editor-help">'+tr('noFormulaRules')+'</div>';
 const usesLiveFx=rules.some(rule=>/(?:exchange_rate|实时汇率)/.test(String(rule.formula||'')));
 if(usesLiveFx){
  const row=state.rows.find(item=>item.formula_exchange_rates&&item.formula_exchange_rates[fieldKey]);
  const fx=(window.__psFormulaFxPreview||{})[fieldKey]||(state.formulaFx||{})[fieldKey]||(row&&row.formula_exchange_rates&&row.formula_exchange_rates[fieldKey]);
  psUpdateFormulaFxPanel(fieldKey,fx,true);
 }else{
  const panel=document.getElementById('ps-formula-fx-panel');if(panel)panel.remove();
 }
};
window.psAddFormulaRule=function(){if(!window.__psFormulaRulesDraft)window.__psFormulaRulesDraft=[];window.__psFormulaRulesDraft.push({formula:'',categories:[]});window.psRenderFormulaRules();};
window.psCopyFormulaRule=function(index){const rule=(window.__psFormulaRulesDraft||[])[index];if(!rule)return;window.__psFormulaRulesDraft.splice(index+1,0,{formula:String(rule.formula||''),categories:[]});window.psRenderFormulaRules();};
window.psDeleteFormulaRule=function(index){(window.__psFormulaRulesDraft||[]).splice(index,1);window.psRenderFormulaRules();};
window.psSetRuleCategory=function(index,category,checked){
 const rule=(window.__psFormulaRulesDraft||[])[index];if(!rule)return;
 if(checked){const taken=(window.__psFormulaRulesDraft||[]).some((x,i)=>i!==index&&(x.categories||[]).includes(category));if(taken){err(new Error(tr('formulaCategoryAssigned')));window.psRenderFormulaRules();return;}if(!rule.categories.includes(category))rule.categories.push(category);}
 else rule.categories=rule.categories.filter(x=>x!==category);
 window.psRenderFormulaRules();
};
window.psRemoveRuleCategory=function(index,category){window.psSetRuleCategory(index,category,false);};
window.psSelectAllRuleCategories=function(index){
 const rule=(window.__psFormulaRulesDraft||[])[index];if(!rule)return;
 const taken=new Set();(window.__psFormulaRulesDraft||[]).forEach((x,i)=>{if(i!==index)(x.categories||[]).forEach(c=>taken.add(c));});
 (window.__psFormulaCategoryList||[]).forEach(c=>{if(!taken.has(c)&&!rule.categories.includes(c))rule.categories.push(c);});
 window.psRenderFormulaRules();
};
window.psClearRuleCategories=function(index){const rule=(window.__psFormulaRulesDraft||[])[index];if(!rule)return;rule.categories=[];window.psRenderFormulaRules();};
window.psFilterRuleCategories=function(index,query){
 const host=document.getElementById('ps-rule-category-list-'+index);if(!host)return;const q=String(query||'').trim().toLowerCase();
 host.querySelectorAll('.ps-rule-category-option').forEach(label=>{const raw=label.querySelector('input')?.value||'';label.style.display=(label.textContent.toLowerCase().includes(q)||raw.toLowerCase().includes(q))?'':'none';});
};
window.psFormulaRuleChanged=function(index,input){
 const rule=(window.__psFormulaRulesDraft||[])[index];if(!rule||!input)return;
 rule.formula=input.isContentEditable?formulaEditorSerialize(input):String(input.value||'');
 const currentFieldKey=document.getElementById('ps-field-key')?.value.trim().toLowerCase()||'';
 rule.missingFields=formulaMissingReferences(rule.formula,currentFieldKey);
 const preview=document.getElementById('ps-formula-rule-preview-'+index);if(preview)preview.textContent=tr('formulaEnterHint');
 const type=document.getElementById('ps-field-type');if(rule.formula.trim()&&type&&type.value!=='formula'){type.value='formula';window.psToggleFormula();}
};
const psRulePreviewRequests=new WeakMap();
window.psPreviewFormulaRule=async function(index){
 const rule=(window.__psFormulaRulesDraft||[])[index];if(!rule)return;const expression=String(rule.formula||'').trim(),preview=document.getElementById('ps-formula-rule-preview-'+index);
 if(!expression){if(preview)preview.textContent=tr('formulaRequired');return;}
 if(!preview)return;
 const schemeId=state.schemeId,editorRequest=window.__psFieldEditorOpenRequest;
 const token={};psRulePreviewRequests.set(preview,token);
 const category=(rule.categories||[])[0],fieldKey=document.getElementById('ps-field-key')?.value.trim().toLowerCase()||'';
 const isCurrent=()=>psRulePreviewRequests.get(preview)===token&&state.schemeId===schemeId&&window.__psFieldEditorOpenRequest===editorRequest&&document.getElementById('ps-formula-rule-preview-'+index)===preview&&(window.__psFormulaRulesDraft||[])[index]===rule&&String(rule.formula||'').trim()===expression&&(rule.categories||[])[0]===category;
 const row=formulaPreviewRow(expression,fieldKey,category)||null;
 const variables=Object.assign({},row&&row.formula_context||{},row&&row.values||{});if(row&&row.srp!=null)variables.srp=Number(row.srp);
 if(fieldKey)delete variables[fieldKey];
 if(preview)preview.textContent=tr('formulaValidating');
 try{const result=await formulaPreviewRequest('/api/price-system/schemes/'+encodeURIComponent(state.schemeId)+'/formula/preview',{formula:expression,exclude_key:fieldKey,variables,sku_code:row&&row.sku_code||'',value_currencies:row&&row.value_currencies||{}});if(!isCurrent())return;if(result.exchange_rate_meta)psUpdateFormulaFxPanel(fieldKey,result.exchange_rate_meta,true);if(preview)preview.textContent=tr('formulaValidPreview')+' · '+(state.scheme.currency||'')+' '+fmt(result.result)+(row?' · '+row.sku_code:'')+(result.exchange_rate_meta?' · '+tr('currentExchangeRate')+' '+formulaExchangeRateLabel(result.exchange_rate_meta):'');}
 catch(e){if(!isCurrent())return;if(preview)preview.textContent=tr('formulaValidationFailed')+'：'+String(e&&e.message||e);}
};
let psFieldEditorCategoryCache={rows:null,values:[]};
function psGetFieldEditorCategories(selected){
  const rows=Array.isArray(state.rows)?state.rows:[];
  if(psFieldEditorCategoryCache.rows!==rows){
    const categories=new Set();
    rows.forEach(row=>{const category=String(row&&row.category||'').trim();if(category)categories.add(category);});
    psFieldEditorCategoryCache={rows,values:Array.from(categories).sort()};
  }
  if(!selected||!selected.size)return psFieldEditorCategoryCache.values;
  const merged=new Set(psFieldEditorCategoryCache.values);
  selected.forEach(category=>{const value=String(category||'').trim();if(value)merged.add(value);});
  if(merged.size===psFieldEditorCategoryCache.values.length)return psFieldEditorCategoryCache.values;
  return Array.from(merged).sort();
}
window.psOpenFieldEditor=async function(id,percentDefault){
 const schemeId=String(state.schemeId||'');
 const requestId=(Number(window.__psFieldEditorOpenRequest)||0)+1;
 window.__psFieldEditorOpenRequest=requestId;
 if(schemeId){
  const cachedCatalog=psGetSchemeData(schemeId);
  const hasFreshCachedCatalog=!!(cachedCatalog&&cachedCatalog.data&&Array.isArray(cachedCatalog.data.fields)&&Date.now()-cachedCatalog.fetchedAt<PS_SCHEME_DATA_TTL);
  if(hasFreshCachedCatalog){
   // The active scheme payload already contains the authoritative field catalog.
   // Reuse it while fresh so opening field settings does not wait for a duplicate request.
   const previousByKey=new Map((state.fields||[]).map(field=>[String(field.field_key||''),field]));
   state.fields=cachedCatalog.data.fields.map(field=>Object.assign({},previousByKey.get(String(field.field_key||''))||{},field));
   if(cachedCatalog.data.scheme&&String(cachedCatalog.data.scheme.id||'')===schemeId)state.scheme=cachedCatalog.data.scheme;
  }else{
   try{
    const catalog=await psFetchSchemeFieldCatalog(schemeId);
    if(requestId!==window.__psFieldEditorOpenRequest||String(state.schemeId||'')!==schemeId)return;
    if(!catalog||catalog.error||!Array.isArray(catalog.fields))throw new Error(catalog&&catalog.error||tr('saveFailed'));
    const previousByKey=new Map((state.fields||[]).map(field=>[String(field.field_key||''),field]));
    const latestFields=catalog.fields;
    // Keep calculated reference metadata, but let the server's current field definition win.
    state.fields=latestFields.map(field=>Object.assign({},previousByKey.get(String(field.field_key||''))||{},field));
    if(catalog.scheme&&String(catalog.scheme.id||'')===schemeId)state.scheme=catalog.scheme;
    psUpdateCachedSchemeFieldCatalog(schemeId,state.fields,state.scheme);
   }catch(error){
    if(requestId===window.__psFieldEditorOpenRequest)err(error);
    return;
   }
  }
 }
 const f=state.fields.find(x=>String(x.id)===String(id))||null,selected=new Set(f?cats(f):[]);
 const categoryList=psGetFieldEditorCategories(selected);
 let formulaRules={};if(f&&f.formula_rules){try{formulaRules=typeof f.formula_rules==='string'?JSON.parse(f.formula_rules):f.formula_rules;}catch(e){formulaRules={};}}
 if(!formulaRules||typeof formulaRules!=='object'||Array.isArray(formulaRules))formulaRules={};
 const isSrp=!!(f&&f.is_builtin_srp),type=f?f.field_type:'amount',isWac=!!(f&&Number(f.sync_wac||0)===1),isQuote=!!(f&&Number(f.sync_quotation||0)===1);const referenceSchemes=state.schemes.filter(item=>String(item.id)!==String(state.schemeId)&&String(item.country||'')===String(state.scheme&&state.scheme.country||'')&&String(item.brand||'')===String(state.scheme&&state.scheme.brand||''));const referenceSchemeId=f&&f.source_scheme_id||((referenceSchemes[0]||{}).id||'');window.__psReferenceFieldDraft=f&&f.source_field_key||'';
 window.__psFormulaCategoryList=categoryList;
 window.__psFormulaRulesDraft=formulaRuleDraftsFromMap(formulaRules,f&&f.formula,Array.from(selected),categoryList).map(rule=>{const formula=formulaNormalizeToKeys(rule.formula,f&&f.field_key);return {formula,categories:rule.categories.slice(),missingFields:formulaMissingReferences(formula,f&&f.field_key)};});
 const allScope=categoryList.length>0&&selected.size===categoryList.length;
 const checks=categoryList.map(category=>'<label class="ps-category-chip"><input type="checkbox" class="ps-cat-check" value="'+esc(category)+'" '+((allScope||selected.has(category))?'checked':'')+' onchange="psUpdateCategorySelectAll()"> <span>'+esc(psCategoryDisplayName(category))+'</span></label>').join('')||'<span class="ps-editor-help">—</span>';
 const formulaSection='<section class="ps-editor-section" id="ps-formula-wrap" style="'+(isWac||isQuote||type==='percent'||type==='reference'?'display:none':'')+'"><div class="ps-editor-section-title ps-formula-rules-title"><strong>'+tr('formulaRulesTitle')+'</strong><button type="button" class="ps-btn primary" onclick="psAddFormulaRule()">＋ '+tr('addFormulaRule')+'</button></div>'+formulaBuilderHtml(f)+'<div class="ps-formula-rules-list" id="ps-formula-rules-list"></div><div class="ps-editor-formula-help">'+tr('formulaBuilderHint')+' '+tr('formulaHelp')+'</div></section>';
 const referenceSchemeOptions=referenceSchemes.map(item=>'<option value="'+esc(item.id)+'" '+(String(item.id)===String(referenceSchemeId)?'selected':'')+'>'+esc(item.sales_channel||item.platform)+(item.shop_name?' / '+esc(item.shop_name):'')+'</option>').join('');
 const referenceSection='<section class="ps-editor-section" id="ps-reference-wrap" style="'+(type==='reference'?'':'display:none')+'"><div class="ps-editor-section-title">'+tr('reference')+'</div><div class="ps-editor-grid"><div class="ps-editor-control"><label>'+tr('referenceSourceScheme')+'</label><select id="ps-reference-scheme" onchange="psReferenceSourceChanged(false)" '+(!referenceSchemes.length?'disabled':'')+'><option value="">'+tr('referenceNoSchemes')+'</option>'+referenceSchemeOptions+'</select></div><div class="ps-editor-control"><label>'+tr('referenceSourceField')+'</label><select id="ps-reference-field" onchange="psReferenceFieldChanged()" disabled><option value="">'+tr('referenceLoading')+'</option></select></div></div><div class="ps-editor-help">'+tr('referenceHelp')+'</div><div id="ps-reference-preview" class="ps-reference-preview">'+tr('referenceLoading')+'</div></section>';
 const percentSection='<section class="ps-editor-section" id="ps-percent-wrap" style="'+(type==='percent'?'':'display:none')+'"><div class="ps-editor-section-title">'+tr('percentSettings')+'</div><div class="ps-percent-setting"><div class="ps-percent-row"><label class="ps-percent-label" for="ps-field-default-percent">'+tr('defaultPercent')+'</label><div class="ps-percent-input-wrap"><input class="ps-percent-input" id="ps-field-default-percent" type="number" min="0" step="0.01" placeholder="8" value="'+esc(percentDefault==null?'':percentDefault)+'"><span class="ps-percent-suffix">%</span></div><button type="button" class="ps-percent-apply" onclick="psApplyPercentToSkus(\''+(f?esc(f.id):'')+'\')">'+tr('batchApplyPercent')+'</button></div><div class="ps-percent-hint">'+tr('percentBatchHint')+'</div></div></section>';
 const categoryScopeSection='<section class="ps-editor-section" id="ps-category-scope-wrap" style="'+(type==='formula'?'display:none':'')+'"'+(isSrp?' hidden':'')+'"><div class="ps-editor-section-title">'+tr('scopeInfo')+'</div><div class="ps-category-toolbar"><button type="button" id="ps-select-all-categories" class="ps-category-select-all '+(allScope?'is-all':'')+'" onclick="psSelectAllCategories()"><span class="ps-checkmark">'+(allScope?'✓':'')+'</span>'+tr('selectAllCategories')+'</button></div><div class="ps-category-chips">'+checks+'</div><div class="ps-editor-help" style="margin-top:8px">'+tr('allCategoriesHelp')+'</div></section>';
 const fieldTypeOptions=isSrp
  ?'<option value="formula" '+(type==='formula'?'selected':'')+'>'+tr('calc')+'</option><option value="reference" '+(type==='reference'?'selected':'')+'>'+tr('reference')+'</option>'
  :'<option value="amount" '+(type==='amount'?'selected':'')+'>'+tr('amount')+'</option><option value="percent" '+(type==='percent'?'selected':'')+'>'+tr('percent')+'</option><option value="number" '+(type==='number'?'selected':'')+'>'+tr('number')+'</option><option value="formula" '+(type==='formula'?'selected':'')+'>'+tr('calc')+'</option><option value="reference" '+(type==='reference'?'selected':'')+'>'+tr('reference')+'</option>';
 const quoteSection='<section class="ps-editor-section" id="ps-field-quotation-wrap" style="'+(type==='amount'&&!isSrp?'':'display:none')+'"><div class="ps-editor-switch-line"><div class="ps-editor-switch-copy"><strong>'+tr('syncQuotationField')+'</strong><p>'+tr('syncQuotationFieldHelp')+'</p></div><input type="checkbox" class="ps-wac-switch" id="ps-field-sync-quotation" onchange="psToggleQuotationField()" '+(isQuote?'checked':'')+'></div></section>';
 const body='<div class="ps-field-editor"><div class="ps-editor-intro">'+tr('fieldEditorHint')+'</div><section class="ps-editor-section"><div class="ps-editor-section-title">'+tr('basicInfo')+'</div><div class="ps-editor-grid"><div class="ps-editor-control"><label>'+tr('fieldName')+'</label><input id="ps-field-name" value="'+esc(f?f.field_name:'')+'" '+(isSrp?'disabled':'')+'></div><div class="ps-editor-control"><label>'+tr('fieldKey')+'</label><input id="ps-field-key" value="'+esc(f?f.field_key:('fee_'+Date.now().toString(36)))+'" '+(f?'disabled':'')+'><span class="ps-editor-help">'+tr('fieldKeyHint')+'</span></div><div class="ps-editor-control"><label>'+tr('fieldType')+'</label><select id="ps-field-type" onchange="psToggleFormula()" '+(isWac||isQuote?'disabled':'')+'>'+fieldTypeOptions+'</select></div><div class="ps-editor-control"><label>'+tr('unit')+'</label><input id="ps-field-unit" '+(isQuote?'disabled':'')+' value="'+esc(f?f.unit:'')+'" placeholder="'+esc(type==='percent'?'%':(state.scheme.currency||''))+'"></div><div class="ps-editor-control"><label>'+tr('displayFormat')+'</label><select id="ps-field-display-format"><option value="auto" '+((!f||!f.display_format||f.display_format==='auto')?'selected':'')+'>'+tr('formatAuto')+'</option><option value="amount" '+(f&&f.display_format==='amount'?'selected':'')+'>'+tr('formatAmount')+'</option><option value="number" '+(f&&f.display_format==='number'?'selected':'')+'>'+tr('formatNumber')+'</option><option value="percent" '+(f&&f.display_format==='percent'?'selected':'')+'>'+tr('formatPercent')+'</option></select></div><div class="ps-editor-control"><label>'+tr('decimalPlaces')+'</label><input id="ps-field-decimal-places" type="number" min="0" max="6" step="1" value="'+esc(f&&f.decimal_places!=null?f.decimal_places:2)+'"></div></div></section>'+categoryScopeSection+referenceSection+'<section class="ps-editor-section" id="ps-field-wac-wrap" style="'+(type==='amount'&&!isSrp?'':'display:none')+'"><div class="ps-editor-switch-line"><div class="ps-editor-switch-copy"><strong>'+tr('syncWacField')+'</strong><p>'+tr('syncWacFieldHelp')+'</p></div><input type="checkbox" class="ps-wac-switch" id="ps-field-sync-wac" onchange="psToggleWacField()" '+(isWac?'checked':'')+'></div></section>'+quoteSection+percentSection+formulaSection+'</div>';
 const footer='<button type="button" class="ps-field-modal-btn" onclick="psCancelFieldEditor()">'+tr('cancel')+'</button><button type="button" class="ps-field-modal-btn primary" onclick="psSaveField(\''+(f?esc(f.id):'')+'\')">'+tr('confirm')+'</button>';
 state.modalLanguageRenderer=function(){window.psOpenFieldEditor(f?f.id:null,percentDefault);};
 openModal(f?tr('edit')+' · '+esc(f.field_name):tr('add')+' '+tr('fields'),body,footer,'modal-lg');
 const modal=document.getElementById('modal-content');if(modal)modal.classList.add('modal-price-field-editor');
 window.__psFieldEditorConfigSnapshot=f?{field_type:String(f.field_type||'amount'),sync_wac:Number(f.sync_wac||0)===1,sync_quotation:Number(f.sync_quotation||0)===1}:null;
 window.__psFieldEditorTypeChangeConfirmed=false;
 window.__psFieldEditorDirty=false;psBindFieldEditorDirtyTracking();
 window.psRenderFormulaRules();window.psFormulaInputChanged();if(type==='reference')window.psReferenceSourceChanged(true);
};
window.__psFieldEditorDirty=false;
window.psCancelFieldEditor=function(){
 if(window.__psFieldEditorDirty&&!confirm(tr('discardChanges')))return;
 window.__psFieldEditorDirty=false;
 window.psOpenFieldsModal();
};
const psDirtyTrackingBoundModals=new WeakSet();
function psBindFieldEditorDirtyTracking(){
 const modal=document.getElementById('modal-content');
 if(!modal||psDirtyTrackingBoundModals.has(modal))return;
 const markDirty=event=>{
  // The shared modal container survives all editors; ignore events from other dialogs.
  if(!modal.classList.contains('modal-price-field-editor'))return;
  if(!event.target||!event.target.matches('input,select,textarea'))return;
  window.__psFieldEditorDirty=true;
 };
 modal.addEventListener('input',markDirty);
 modal.addEventListener('change',markDirty);
 psDirtyTrackingBoundModals.add(modal);
}
window.psUpdateCategorySelectAll=function(){
 const checks=Array.from(document.querySelectorAll('.ps-cat-check'));const checked=checks.filter(x=>x.checked).length;const button=document.getElementById('ps-select-all-categories');
 const all=checks.length>0&&checked===checks.length;
 if(button){button.classList.toggle('is-all',all);const mark=button.querySelector('.ps-checkmark');if(mark)mark.textContent=all?'✓':'';}
};
function psConfirmFieldEditorConfigChange(){
 const original=window.__psFieldEditorConfigSnapshot;
 if(!original||window.__psFieldEditorTypeChangeConfirmed)return true;
 const type=document.getElementById('ps-field-type'),wac=document.getElementById('ps-field-sync-wac'),quote=document.getElementById('ps-field-sync-quotation');
 const nextType=String(type&&type.value||'amount'),nextWac=!!(wac&&wac.checked),nextQuote=!!(quote&&quote.checked);
 const destructive=(original.field_type==='formula'&&nextType!=='formula')||
  (original.field_type==='reference'&&nextType!=='reference')||
  (!!original.sync_wac!==nextWac)||(!!original.sync_quotation!==nextQuote);
 if(!destructive)return true;
 if(confirm(tr('fieldTypeChangeWarning'))){window.__psFieldEditorTypeChangeConfirmed=true;return true;}
 if(type)type.value=original.field_type||'amount';
 if(wac)wac.checked=!!original.sync_wac;
 if(quote)quote.checked=!!original.sync_quotation;
 if(type)type.disabled=!!original.sync_wac||!!original.sync_quotation;
 const unit=document.getElementById('ps-field-unit');if(unit)unit.disabled=!!original.sync_quotation;
 return false;
}
window.psToggleFormula=function(){
 if(!psConfirmFieldEditorConfigChange())return;
 const t=document.getElementById('ps-field-type')?.value,w=document.getElementById('ps-formula-wrap'),p=document.getElementById('ps-percent-wrap'),a=document.getElementById('ps-field-wac-wrap'),qWrap=document.getElementById('ps-field-quotation-wrap'),scope=document.getElementById('ps-category-scope-wrap'),reference=document.getElementById('ps-reference-wrap'),c=document.getElementById('ps-field-sync-wac'),q=document.getElementById('ps-field-sync-quotation'),formula=document.getElementById('ps-field-formula');
 if(a)a.style.display=t==='amount'?'':'none';
 if(qWrap)qWrap.style.display=t==='amount'?'':'none';
 if(t!=='amount'){if(c)c.checked=false;if(q)q.checked=false;}
 if(w)w.style.display=(c&&c.checked)||(q&&q.checked)||t==='percent'||t==='reference'?'none':'';
 if(reference)reference.style.display=t==='reference'?'':'none';
 if(p)p.style.display=t==='percent'?'':'none';
 if(scope)scope.style.display=t==='formula'?'none':'';
 if(t!=='formula'&&formula&&formula.value.trim())formula.value='';
 if(t==='reference'){if(c)c.checked=false;if(q)q.checked=false;window.psReferenceSourceChanged(true);}
};
window.psToggleWacField=function(){const c=document.getElementById('ps-field-sync-wac'),q=document.getElementById('ps-field-sync-quotation'),t=document.getElementById('ps-field-type');if(c&&t){if(c.checked){t.value='amount';if(q)q.checked=false;}t.disabled=!!c.checked;}window.psToggleFormula();};
window.psToggleQuotationField=function(){const q=document.getElementById('ps-field-sync-quotation'),c=document.getElementById('ps-field-sync-wac'),t=document.getElementById('ps-field-type'),u=document.getElementById('ps-field-unit');if(q&&t){if(q.checked){t.value='amount';if(c)c.checked=false;}t.disabled=!!q.checked;if(u)u.disabled=!!q.checked;}window.psToggleFormula();};
window.psReferenceSourceChanged=async function(preserveField){
 const sourceSelect=document.getElementById('ps-reference-scheme'),fieldSelect=document.getElementById('ps-reference-field'),preview=document.getElementById('ps-reference-preview');
 if(!sourceSelect||!fieldSelect)return;
 const sourceId=String(sourceSelect.value||''),targetSchemeId=String(state.schemeId||'');
 const requestId=(Number(window.__psReferenceSourceRequest)||0)+1;
 window.__psReferenceSourceRequest=requestId;
 const stillCurrent=()=>window.__psReferenceSourceRequest===requestId&&String(state.schemeId||'')===targetSchemeId&&document.getElementById('ps-reference-scheme')===sourceSelect&&document.getElementById('ps-reference-field')===fieldSelect&&document.getElementById('ps-reference-preview')===preview&&String(sourceSelect.value||'')===sourceId;
 if(!sourceId){fieldSelect.innerHTML='<option value="">'+tr('referenceNoFields')+'</option>';fieldSelect.disabled=true;if(preview)preview.textContent=tr('referenceNoSchemes');return;}
 fieldSelect.disabled=true;fieldSelect.innerHTML='<option value="">'+tr('referenceLoading')+'</option>';
 if(preview)preview.textContent=tr('referenceLoading');
 try{
  const data=await psFetchSchemeFieldCatalog(sourceId);
  if(!stillCurrent())return;
  const fields=data.fields||[];
  window.__psReferenceFields=fields;window.__psReferenceSchemeMeta=data.scheme||{};
  const wanted=preserveField?String(window.__psReferenceFieldDraft||''):'';
  fieldSelect.innerHTML=fields.map(item=>'<option value="'+esc(item.field_key)+'">'+esc(item.field_name)+'</option>').join('')||'<option value="">'+tr('referenceNoFields')+'</option>';
  fieldSelect.disabled=!fields.length;
  fieldSelect.value=fields.some(item=>item.field_key===wanted)?wanted:(fields[0]?fields[0].field_key:'');
  window.__psReferenceFieldDraft=fieldSelect.value;
  const chosen=fields.find(item=>item.field_key===fieldSelect.value);
  const unit=document.getElementById('ps-field-unit'),format=document.getElementById('ps-field-display-format'),places=document.getElementById('ps-field-decimal-places');
  if(chosen){
   if(unit)unit.value=chosen.unit||((chosen.field_type==='amount'||chosen.display_format==='amount')?data.scheme.currency||'':'');
   if(format)format.value=chosen.display_format||'auto';
   if(places)places.value=chosen.decimal_places==null?2:chosen.decimal_places;
  }
  await window.psReferenceFieldChanged();
 }catch(error){
  if(!stillCurrent())return;
  fieldSelect.disabled=true;
  if(preview)preview.textContent=String(error&&error.message||error);
 }
};
window.psReferenceFieldChanged=async function(){
 const sourceSelect=document.getElementById('ps-reference-scheme'),fieldSelect=document.getElementById('ps-reference-field'),preview=document.getElementById('ps-reference-preview');
 if(!sourceSelect||!fieldSelect||!preview)return;
 const sourceId=String(sourceSelect.value||''),fieldKey=String(fieldSelect.value||'');
 const requestId=(Number(window.__psReferencePreviewRequest)||0)+1;
 window.__psReferencePreviewRequest=requestId;
 const stillCurrent=()=>window.__psReferencePreviewRequest===requestId&&document.getElementById('ps-reference-scheme')===sourceSelect&&document.getElementById('ps-reference-field')===fieldSelect&&document.getElementById('ps-reference-preview')===preview&&String(sourceSelect.value||'')===sourceId&&String(fieldSelect.value||'')===fieldKey;
 window.__psReferenceFieldDraft=fieldKey;
 const chosen=(window.__psReferenceFields||[]).find(item=>item.field_key===fieldKey);
 if(chosen){const unit=document.getElementById('ps-field-unit'),format=document.getElementById('ps-field-display-format'),places=document.getElementById('ps-field-decimal-places');const meta=window.__psReferenceSchemeMeta||{};if(unit)unit.value=chosen.unit||((chosen.field_type==='amount'||chosen.display_format==='amount')?meta.currency||'':'');if(format)format.value=chosen.display_format||'auto';if(places)places.value=chosen.decimal_places==null?2:chosen.decimal_places;}
 if(!sourceId||!fieldKey){preview.textContent=tr('referenceNoFields');return;}
 preview.textContent=tr('referenceLoading');
 try{
  // Share the existing permission-scoped scheme cache and in-flight request.
  // This is a display-only sample; server-side formula/reference calculation is unchanged.
  const data=await psFetchSchemeData(sourceId,false);
  if(!stillCurrent())return;
  const sourceField=(data.fields||[]).find(item=>item.field_key===fieldKey);
  const sample=state.rows.slice(0,3);
  const sampleKeys=new Set(sample.map(row=>String(row.sku_code||'')));
  const sourceRows=new Map();
  for(const row of data.rows||[]){const key=String(row.sku_code||'');if(sampleKeys.has(key))sourceRows.set(key,row);}
  const body=sample.map(row=>{
   const sourceRow=sourceRows.get(String(row.sku_code||''));
   const value=sourceRow&&sourceRow.values?sourceRow.values[fieldKey]:null;
   const shown=value==null?'—':fieldText(value,sourceField||{field_type:'number',display_format:'number'});
   return '<tr><td>'+esc(row.sku_code)+'</td><td>'+esc(shown)+'</td></tr>';
  }).join('');
  preview.innerHTML='<div class="ps-reference-preview-title">'+tr('referencePreview')+' · '+esc((data.scheme.sales_channel||data.scheme.platform)+' / '+(sourceField?sourceField.field_name:fieldKey))+'</div><div class="ps-reference-preview-table"><table><thead><tr><th>SKU</th><th>'+esc(sourceField?sourceField.field_name:fieldKey)+'</th></tr></thead><tbody>'+(body||'<tr><td colspan="2">—</td></tr>')+'</tbody></table></div>';
 }catch(error){if(stillCurrent())preview.textContent=String(error&&error.message||error);}
};
window.psSaveField=async function(id){
 const saveButton=Array.from(document.querySelectorAll('#modal-footer button')).find(button=>button.getAttribute('onclick')&&button.getAttribute('onclick').includes('psSaveField('));
 if(window.__psFieldSaveInFlight)return;
 const schemeId=String(state.schemeId||'');
 if(!schemeId||!state.scheme||String(state.scheme.id||'')!==schemeId)return;
 const scope=psCurrentCacheScope();
 const editorRequest=window.__psFieldEditorOpenRequest;
 const ownsEditor=()=>!!(saveButton&&saveButton.isConnected&&window.__psFieldEditorOpenRequest===editorRequest&&document.getElementById('modal-content')?.classList.contains('modal-price-field-editor'));
 window.__psFieldSaveInFlight=true;
 if(saveButton){saveButton.disabled=true;saveButton.dataset.originalText=saveButton.textContent;saveButton.textContent=tr('saving')||tr('save');}
 try{
  const data=collectFieldEditorValues();
  if(id==='builtin-srp')await api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/formula','PUT',data.field_type==='reference'?{field_type:'reference',source_scheme_id:data.source_scheme_id,source_field_key:data.source_field_key}:{field_type:'formula',srp_formula:data.formula,srp_formula_rules:data.formula_rules});
  else await api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields','POST',Object.assign({id:id||undefined},data));
  if(ownsEditor())window.__psFieldEditorDirty=false;
  const refreshed=await psRefreshSavedField(schemeId,scope);
  if(refreshed&&ownsEditor()&&!psDirtyCount())window.psOpenFieldsModal();
  else if(ownsEditor())closeModal();
  if(refreshed&&typeof showToast==='function')showToast(tr('fieldSaved'),'success');
 }catch(e){err(e);}
 finally{
  window.__psFieldSaveInFlight=false;
  if(saveButton&&saveButton.isConnected){saveButton.disabled=false;if(saveButton.dataset.originalText)saveButton.textContent=saveButton.dataset.originalText;}
 }
};
window.psApplyPercentToSkus=async function(id){
 const data=collectFieldEditorValues(),input=document.getElementById('ps-field-default-percent'),raw=input&&input.value.trim();
 if(data.field_type!=='percent'){err(new Error(tr('percentRequired')));return;}
 if(raw===''||!Number.isFinite(Number(raw))||Number(raw)<0){err(new Error(tr('percentRequired')));if(input)input.focus();return;}
 let savedField=null;
 try{
  savedField=await api('/api/price-system/schemes/'+encodeURIComponent(state.schemeId)+'/fields','POST',Object.assign({id:id||undefined},data));
  const percent=Number(raw),categories=data.applicable_categories;
  const matched=state.rows.filter(row=>!categories.length||categories.includes(String(row.category||'').trim()));
  if(!matched.length)throw new Error(tr('noPercentSkus'));
  const rows=matched.map(row=>({sku_code:row.sku_code,values:{[data.field_key]:percent}}));
  for(let i=0;i<rows.length;i+=2000)await api('/api/price-system/schemes/'+encodeURIComponent(state.schemeId)+'/values','POST',{rows:rows.slice(i,i+2000)});
  closeModal();await loadData(state.schemeId);window.psOpenFieldEditor(savedField.id,raw);
  if(typeof showToast==='function')showToast(tr('percentApplied')+' ('+matched.length+')','success');
 }catch(e){
  if(savedField){try{closeModal();await loadData(state.schemeId);window.psOpenFieldEditor(savedField.id,raw);}catch(refreshError){}}
  err(e);
 }
};
function psFieldFormulaReferencesKey(expression,key){
 const source=String(expression||'');
 const target=String(key||'').trim().toLowerCase();
 if(!source||!target)return false;
 const tokens=source.match(/[A-Za-z_][A-Za-z0-9_]*/g)||[];
 return tokens.some(token=>token.toLowerCase()===target);
}
function psFieldDependents(field){
 const key=String(field&&field.field_key||'').trim();
 if(!key)return [];
 const dependents=[];
 (state.fields||[]).forEach(candidate=>{
  if(String(candidate.id)===String(field.id))return;
  const rules=psFieldCopyParseRules(candidate.formula_rules);
  const expressions=[candidate.formula,...Object.values(rules)];
  if(expressions.some(expression=>psFieldFormulaReferencesKey(expression,key))){
   dependents.push(priceFieldDisplayName(candidate)||candidate.field_key);
  }
 });
 const scheme=state.scheme||{};
 const schemeRules=psFieldCopyParseRules(scheme.srp_formula_rules);
 if(psFieldFormulaReferencesKey(scheme.srp_formula,key)||Object.values(schemeRules).some(expression=>psFieldFormulaReferencesKey(expression,key))){
  dependents.push('SRP');
 }
 return Array.from(new Set(dependents));
}
window.__psFieldDeleteInFlight=false;
window.psDeleteField=async function(id){
 const field=(state.fields||[]).find(item=>String(item.id)===String(id));
 const schemeId=String(state.schemeId||'');
 if(!field||!schemeId||window.__psFieldDeleteInFlight)return;
 const dependents=psFieldDependents(field);
 if(dependents.length){
  const names=dependents.slice(0,8).join('、')+(dependents.length>8?' 等 '+dependents.length+' 个字段':'');
  err(new Error(tr('fieldDeleteHasDependencies')+'：'+names));
  return;
 }
 if(!confirm(tr('delete')+'：'+field.field_name+'？'))return;
 window.__psFieldDeleteInFlight=true;
 try{
  await api('/api/price-system/schemes/'+encodeURIComponent(schemeId)+'/fields/'+encodeURIComponent(id),'DELETE');
  await loadData(schemeId);window.psOpenFieldsModal();
  if(typeof showToast==='function')showToast(tr('fieldDeleted'),'success');
 }catch(error){err(error);}
 finally{window.__psFieldDeleteInFlight=false;}
};
window.psOpenVersionsModal=async function(){
 if(!state.scheme||!allowDiscardDirty())return;
 try{
  const versions=await api('/api/price-system/schemes/'+encodeURIComponent(state.schemeId)+'/versions');
  const body=versions.length?versions.map(item=>
   '<div class="ps-version"><div><strong>'+tr('version')+' #'+esc(item.version_no)+'</strong> · '+esc(item.note||'')+
   '<div class="ps-version-meta">'+esc(item.created_by_name||'')+' · '+esc(item.created_at||'')+'</div></div>'+
   '<div class="ps-version-actions"><button type="button" class="ps-btn" onclick="psViewVersionDiff(\''+esc(item.id)+'\','+Number(item.version_no)+',1)">'+tr('viewChanges')+'</button>'+
   '<button type="button" class="ps-btn" onclick="psRestoreVersion(\''+esc(item.id)+'\','+Number(item.version_no)+')">'+tr('restore')+'</button></div></div>'
  ).join(''):'<div class="ps-empty">'+tr('noHistory')+'</div>';
  state.modalLanguageRenderer=function(){window.psOpenVersionsModal();};
  openModal(tr('history'),body,'<button class="btn btn-secondary" onclick="closeModal()">'+tr('close')+'</button>','modal-lg');
 }catch(error){err(error);}
};
function psFormatVersionDiffValue(value,propertyKey){
 if(value===null||value===undefined||value==='')return '—';
 if(propertyKey==='sync_wac'||propertyKey==='sync_quotation'||propertyKey==='is_active')return value?tr('enabled'):tr('disabled');
 if(propertyKey==='field_type')return ({amount:tr('amount'),percent:tr('percent'),number:tr('number'),formula:tr('calc'),reference:tr('referenceType')})[value]||String(value);
 if(propertyKey==='display_format')return ({auto:tr('formatAuto'),amount:tr('formatAmount'),number:tr('formatNumber'),percent:tr('formatPercent')})[value]||String(value);
 if(Array.isArray(value))return value.length?value.join(', '):tr('allCategories');
 if(typeof value==='object'){
  if(Object.prototype.hasOwnProperty.call(value,'value')){
   const amount=Number(value.value);
   let text=(value.currency?currencySymbol(value.currency)+' ':'')+(Number.isFinite(amount)?amount.toLocaleString(undefined,{maximumFractionDigits:8}):String(value.value));
   const meta=[];
   if(value.ci_no)meta.push('CI '+value.ci_no);
   if(value.warehouse)meta.push(value.warehouse);
   if(value.version_no)meta.push('WAC #'+value.version_no);
   if(value.last_inbound_date)meta.push(value.last_inbound_date);
   return text+(meta.length?' ('+meta.join(' · ')+')':'');
  }
  if(propertyKey==='formula_rules')return Object.keys(value).sort().map(key=>key+'：'+value[key]).join('；')||'—';
  return Object.keys(value).sort().map(key=>key+'：'+value[key]).join('；')||'—';
 }
 if(typeof value==='number')return value.toLocaleString(undefined,{maximumFractionDigits:8});
 return String(value);
}
function psVersionActionText(action){
 return action==='added'?tr('added'):(action==='removed'?tr('removed'):tr('updated'));
}
function psVersionPropertyLabel(item){
 const labels={currency:'currency',srp_formula:'formula',srp_formula_rules:'formulaRulesTitle',srp_source_scheme_id:'referenceSourceScheme',srp_source_field_key:'referenceSourceField',srp_sort_order:'fieldOrderTitle',status:'status',shop_name:'shop',platform:'platform',field_name:'fieldName',field_type:'fieldType',unit:'unit',applicable_categories:'categoryScope',formula:'formulaText',formula_rules:'formulaRulesTitle',display_format:'displayFormat',decimal_places:'decimalPlaces',sync_wac:'syncWacField',sync_quotation:'syncQuotationField',sort_order:'fieldOrderTitle',is_active:'status'};
 return tr(labels[item.property_key]||item.property_key||'');
}
function psRenderVersionDiffTable(rows,includeSku){
 if(!rows||!rows.length)return '<div class="ps-version-diff-empty">'+tr('noChanges')+'</div>';
 const header=includeSku
  ?'<tr><th style="width:75px">'+tr('changeType')+'</th><th style="width:130px">'+tr('sku')+'</th><th style="width:140px">'+tr('fieldName')+'</th><th>'+tr('beforeValue')+'</th><th>'+tr('afterValue')+'</th></tr>'
  :'<tr><th style="width:75px">'+tr('changeType')+'</th><th style="width:145px">'+tr('changeTarget')+'</th><th style="width:135px">'+tr('fieldName')+'</th><th>'+tr('beforeValue')+'</th><th>'+tr('afterValue')+'</th></tr>';
 const body=rows.map(item=>{
  const kind=includeSku
   ?(item.change_type==='srp_value'?tr('srpValue'):(item.change_type==='landing_cost'?tr('landingCost'):tr('manualValue')))
   :(item.scope==='scheme'?tr('schemeUpdated'):(item.action==='added'?tr('fieldAdded'):(item.action==='removed'?tr('fieldRemoved'):tr('fieldUpdated'))));
  const name=includeSku?(item.field_name||item.field_key||'—'):psVersionPropertyLabel(item);
  const target=includeSku?(item.sku_code||'—'):(item.scope==='scheme'?tr('scheme'):(item.field_name||item.field_key||'—'));
  const before=psFormatVersionDiffValue(item.old_value,item.property_key);
  const after=psFormatVersionDiffValue(item.new_value,item.property_key);
  return '<tr><td>'+psVersionActionText(item.action)+'<div class="ps-version-diff-muted">'+kind+'</div></td>'+
   '<td>'+esc(target)+'</td><td>'+esc(name)+'</td>'+
   '<td>'+esc(before)+'</td><td>'+esc(after)+'</td></tr>';
 }).join('');
 return '<div class="ps-version-diff-table-wrap"><table class="ps-version-diff-table"><thead>'+header+'</thead><tbody>'+body+'</tbody></table></div>';
}
window.psViewVersionDiff=async function(id,no,page){
 const currentPage=Math.max(1,Number(page||1));
 try{
  const data=await api('/api/price-system/schemes/'+encodeURIComponent(state.schemeId)+'/versions/'+encodeURIComponent(id)+'/diff?page='+currentPage+'&page_size=100');
  const comparison=data.has_previous?tr('compareWith')+' #'+data.previous_version_no:tr('initialVersion');
  const summary=data.summary||{};
  const pills=[
   tr('settingsChanges')+' '+Number(summary.scheme_changes||0),
   tr('fieldChanges')+' '+Number(summary.field_changes||0),
   tr('skuDataChanges')+' '+Number(summary.sku_changes||0)
  ];
  let body='<div class="ps-version-diff-summary">'+pills.map(item=>'<span class="ps-version-diff-pill">'+esc(item)+'</span>').join('')+'</div>'+
   '<div class="ps-version-meta">'+esc(comparison)+' · '+esc(data.created_at||'')+'</div>';
  const settings=(data.scheme_changes||[]).concat(data.field_changes||[]);
  if(settings.length){
   body+='<div class="ps-version-diff-section">'+tr('settingsChanges')+'</div>'+psRenderVersionDiffTable(settings,false);
  }
  if((data.sku_changes||[]).length||Number(summary.sku_changes||0)){
   body+='<div class="ps-version-diff-section">'+tr('skuDataChanges')+' · '+tr('totalItems').replace('{count}',String(summary.sku_changes||0))+'</div>'+
    psRenderVersionDiffTable(data.sku_changes,true);
  }
  if(!settings.length&&!Number(summary.sku_changes||0))body+='<div class="ps-version-diff-empty">'+tr('noChanges')+'</div>';
  const pagination=data.pagination||{page:1,page_count:1,total:0};
  const footer=(pagination.page_count>1
   ?'<div class="ps-version-diff-pagination"><button type="button" class="ps-btn" '+(pagination.page<=1?'disabled':'')+' onclick="psViewVersionDiff(\''+esc(id)+'\','+Number(no)+','+(pagination.page-1)+')">'+tr('previousPage')+'</button><span>'+tr('page')+' '+pagination.page+' / '+pagination.page_count+'</span><button type="button" class="ps-btn" '+(pagination.page>=pagination.page_count?'disabled':'')+' onclick="psViewVersionDiff(\''+esc(id)+'\','+Number(no)+','+(pagination.page+1)+')">'+tr('nextPage')+'</button></div>'
   :'')+'<button class="btn btn-secondary" onclick="closeModal()">'+tr('close')+'</button>';
  state.modalLanguageRenderer=function(){window.psViewVersionDiff(id,no,pagination.page);};
  openModal(tr('version')+' #'+Number(no)+' · '+tr('changeDetails'),body,footer,'modal-lg');
 }catch(error){err(error);}
};

window.psRestoreVersion=async function(id,no){if(!confirm(tr('restore')+' #'+no+'？'))return;try{await api('/api/price-system/schemes/'+encodeURIComponent(state.schemeId)+'/versions/'+encodeURIComponent(id)+'/restore','POST',{});closeModal();await loadData(state.schemeId);if(typeof showToast==='function')showToast(tr('restored'),'success');}catch(e){err(e);}};
window.psDownloadImportTemplate=function(){
 if(!state.scheme||!state.rows.length||typeof XLSX==='undefined')return;
 const manual=state.fields.filter(f=>f.field_type!=='formula'&&f.field_type!=='reference'&&Number(f.sync_wac||0)!==1&&Number(f.sync_quotation||0)!==1);
 const headers=['SKU',tr('category'),tr('srp')].concat(manual.map(f=>f.field_name+' ['+f.field_key+']'));
 const rows=state.rows.map(r=>[r.sku_code,r.category||'',''].concat(manual.map(()=>'')));
 const ws=XLSX.utils.aoa_to_sheet([headers].concat(rows));ws['!cols']=headers.map((h,i)=>({wch:i===0?30:(i===1?20:18)}));
 const note=XLSX.utils.aoa_to_sheet([[tr('templateInstructions'),tr('templateSku')],[tr('srp')+' / '+tr('fields'),tr('templateSrp')],[tr('landingCost'),tr('templateLanding')],[tr('category')+' / '+tr('stock'),tr('templateStock')]]);note['!cols']=[{wch:28},{wch:78}];
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,tr('downloadTemplate'));XLSX.utils.book_append_sheet(wb,note,tr('templateInstructions'));
 const name=['Price',state.scheme.country,state.scheme.brand,state.scheme.platform,'Import_Template'].join('_').replace(/[\\/:*?"<>|]/g,'_');XLSX.writeFile(wb,name+'.xlsx');
};
window.psToggleActionsMenu=function(event){if(event&&event.stopPropagation)event.stopPropagation();const menu=document.getElementById('ps-actions-menu'),button=document.querySelector('#ps-root .ps-actions-toggle');if(!menu||!button)return;const open=menu.hidden;menu.hidden=!open;button.setAttribute('aria-expanded',open?'true':'false');};
window.psCloseActionsMenu=function(){const menu=document.getElementById('ps-actions-menu'),button=document.querySelector('#ps-root .ps-actions-toggle');if(menu)menu.hidden=true;if(button)button.setAttribute('aria-expanded','false');};
window.psClickImport=function(){if(!allowDiscardDirty())return;const x=document.getElementById('ps-import-file');if(x){x.value='';x.click();}};
window.psHandleImport=async function(input){
 const file=input&&input.files&&input.files[0];if(!file)return;if(typeof XLSX==='undefined'){err(new Error('XLSX library unavailable'));return;}
 try{const wb=XLSX.read(await file.arrayBuffer(),{type:'array'}),ws=wb.Sheets[wb.SheetNames[0]],data=XLSX.utils.sheet_to_json(ws,{header:1,defval:''});if(!data.length)return;
   const headers=data[0].map(x=>String(x||'').trim());const skuIdx=headers.findIndex(x=>/^(SKU|SKU \u7f16\u7801|SKU\u7f16\u7801|SKU Code)$/i.test(x));if(skuIdx<0){err(new Error(tr('skuRequired')));return;}
   const srpIdx=headers.findIndex(x=>/^(SRP|\u5efa\u8bae\u96f6\u552e\u4ef7)$/i.test(x));const col={};headers.forEach((h,i)=>{const m=h.match(/\[([a-z][a-z0-9_]{1,39})\]\s*$/i);if(m)col[m[1].toLowerCase()]=i;});
  const manual=state.fields.filter(f=>f.field_type!=='formula'&&f.field_type!=='reference'&&Number(f.sync_wac||0)!==1&&Number(f.sync_quotation||0)!==1).filter(f=>{if(Object.prototype.hasOwnProperty.call(col,f.field_key))return true;const idx=headers.findIndex(h=>h===f.field_name);if(idx>=0){col[f.field_key]=idx;return true;}return false;});const rows=[];
  data.slice(1).forEach(r=>{const sku_code=String(r[skuIdx]||'').trim();if(!sku_code)return;const values={};manual.forEach(f=>{const v=r[col[f.field_key]];if(v!==''&&v!=null)values[f.field_key]=Number(v);});const row={sku_code,values};if(srpIdx>=0&&r[srpIdx]!==''&&r[srpIdx]!=null){const srp=Number(r[srpIdx]);if(!Number.isFinite(srp)||srp<0)throw new Error('SKU '+sku_code+' SRP must be a valid non-negative number');row.srp=srp;}if(Object.keys(values).length||Object.prototype.hasOwnProperty.call(row,'srp'))rows.push(row);});
  if(!rows.length){err(new Error('No valid SKU values found'));return;}const result=await api('/api/price-system/schemes/'+encodeURIComponent(state.schemeId)+'/values','POST',{rows});await loadData(state.schemeId);if(typeof showToast==='function')showToast(tr('importDone')+' / '+(result.saved_cells||0),'success');
 }catch(e){err(e);}finally{if(input)input.value='';}
};
window.psExportExcel=async function(){
 if(!allowDiscardDirty())return;if(typeof XLSX==='undefined'||!state.rows.length||!state.scheme)return;
 await psRefreshSalesPeriodMetrics(state.schemeId,psGetSalesPeriodRange());
 const visibleSystemColumns=psGetVisibleSystemColumns();
 const visibleFields=psGetVisibleFields(state.fields);
 const exportFields=visibleFields.filter(f=>f.field_key!=='srp');
 const includeSrp=visibleFields.some(f=>f.field_key==='srp');
 const rangeLabel=psSalesPeriodRangeLabel(psGetSalesPeriodRange());
 const systemExportColumns=visibleSystemColumns.flatMap(column=>{
  switch(column.key){
   case '__category':return [{key:'category',label:tr('category')}];
   case '__sku':return [{key:'sku',label:tr('sku')}];
   case '__sales_period':return [{key:'sales_period',label:tr('salesPeriod')+' ('+rangeLabel+')'}];
   case '__sales_contribution':return [{key:'sales_contribution',label:tr('salesContribution')}];
   case '__forecast_avg_sales':return [{key:'forecast_avg_sales',label:forecastAverageLabel()}];
   case '__stock_qty':return [{key:'stock_qty',label:tr('stock')},{key:'days_since_last_inbound',label:tr('daysSinceInboundHeader')}];
   case '__available_turnover':return [{key:'available_turnover',label:tr('availableTurnover')}];
   case '__projected_wac':return [{key:'projected_wac',label:tr('projectedWac')}];
   default:return [];
  }
 });
 const headers=systemExportColumns.map(column=>column.label).concat(exportFields.map(f=>f.field_name),includeSrp?[tr('srp')]:[]);
 const rows=state.rows.map(r=>{
  const metric=psSalesPeriodMetricForRow(r);
  const contribution=metric&&metric.contribution!=null?(metric.direction==='down'?'↓ ':'↑ ')+Number(metric.contribution).toFixed(1)+'%':'';
  const systemValues=systemExportColumns.map(column=>{
   switch(column.key){
    case 'category':return r.category||'';
    case 'sku':return r.sku_code;
    case 'sales_period':return state.salesPeriodAvailable?(metric?Number(metric.current)||0:0):'';
    case 'sales_contribution':return contribution;
    case 'forecast_avg_sales':return r.forecast_avg_sales==null?'':Number(r.forecast_avg_sales)||0;
    case 'stock_qty':return Number(r.stock_qty||0);
    case 'days_since_last_inbound':return r.days_since_last_inbound==null?'':Number(r.days_since_last_inbound);
    case 'available_turnover':return r.available_turnover==null?'':Number(r.available_turnover);
    case 'projected_wac':return r.projected_wac==null?'':Number(r.projected_wac);
    default:return '';
   }
  });
  return systemValues.concat(exportFields.map(f=>r.values?r.values[f.field_key]:null),includeSrp?[r.srp==null?'':r.srp]:[]);
 });
 const sh=XLSX.utils.aoa_to_sheet([headers].concat(rows));
 exportFields.forEach((f,index)=>{
  const columnIndex=systemExportColumns.length+index;
  if(f.display_format==='percent'&&f.field_type==='formula'){
   for(let rowIndex=1;rowIndex<=rows.length;rowIndex++){const cell=sh[XLSX.utils.encode_cell({r:rowIndex,c:columnIndex})];if(cell)cell.z='0.00%';}
  }else if(f.display_format==='percent'||(f.display_format==='auto'&&f.field_type==='percent')){
   for(let rowIndex=1;rowIndex<=rows.length;rowIndex++){const cell=sh[XLSX.utils.encode_cell({r:rowIndex,c:columnIndex})];if(cell)cell.z='0.00"%"';}
  }
 });
 sh['!cols']=headers.map((h,i)=>({wch:i===1?28:18}));
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,sh,'Price System');
 const name=['Price',state.scheme.country,state.scheme.brand,state.scheme.platform].join('_').replace(/[\\/:*?"<>|]/g,'_');
 XLSX.writeFile(wb,name+'.xlsx');if(typeof showToast==='function')showToast(tr('exportDone'),'success');
};
window.psDeactivateScheme=async function(){if(!state.scheme||!allowDiscardDirty()||!confirm(tr('stopConfirm')))return;try{await api('/api/price-system/schemes/'+encodeURIComponent(state.schemeId),'DELETE');state.schemeId='';await loadSchemes('');}catch(e){err(e);}};
window.psDeleteScheme=function(){
 if(!state.scheme||!allowDiscardDirty())return;
 const body='<div style="font-size:13px;line-height:1.65;color:#444"><p>'+tr('deleteSchemeConfirm')+'</p><div style="margin:10px 0;padding:10px 12px;border-radius:8px;background:#f5f5f7;color:#1d1d1f;font-weight:600">'+esc(schemeLabel(state.scheme))+'</div><p style="color:#b42318">'+tr('deleteSchemeWarning')+'</p></div>';
 state.modalLanguageRenderer=function(){window.psDeleteScheme();};
 openModal(tr('deleteSchemeTitle'),body,'<button class="btn btn-secondary" onclick="closeModal()">'+tr('cancel')+'</button><button class="btn btn-primary" style="background:#d93025;border-color:#d93025" onclick="psConfirmDeleteScheme()">'+tr('deleteScheme')+'</button>','modal-md');
};
window.psConfirmDeleteScheme=async function(){
 const id=state.schemeId;if(!id)return;
 try{await api('/api/price-system/schemes/'+encodeURIComponent(id)+'/permanent','DELETE');closeModal();state.schemeId='';await loadSchemes('');if(typeof showToast==='function')showToast(tr('schemeDeleted'),'success');}
 catch(e){err(e);}
};
async function psLoadInitialData(){
 // Independent reads: render still waits for both metadata and the scheme list.
 const [,schemes]=await Promise.all([meta(),api('/api/price-system/schemes')]);
 await loadSchemes(undefined,schemes);
}
window.renderPriceSystem=async function(){navI18n();styles();psSetDirtyState({});shell();try{await psLoadInitialData();}catch(e){err(e);const m=document.getElementById('ps-main');if(m)m.innerHTML='<div class="ps-card"><div class="ps-empty">'+esc(e.message||tr('saveFailed'))+'</div></div>';}};
})();