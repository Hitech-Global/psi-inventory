'use strict';

/**
 * TikTok Accounts API（自有账号）字段与权限目录。
 *
 * 字段全集以线上 `/business/get/` 与 `/business/video/list/` 返回的
 * "not one of the allowed values ... correct is ..." 白名单为准，
 * 按 scope 分组裁剪：只请求当前 token 已授权的字段，避免整包 40130。
 */

const ACCOUNT_SCOPE_DEFS = Object.freeze([
  { key: 'user.info.basic', label: '账号基础档案', impact: '昵称、头像与基础开关' },
  { key: 'user.info.username', label: '用户名', impact: 'username 唯一用户名' },
  { key: 'user.info.profile', label: '简介与认证', impact: '个人简介、主页链接、蓝V认证' },
  { key: 'user.account.type', label: '账号类型', impact: '是否为认证企业号' },
  { key: 'user.info.stats', label: '粉丝与作品统计', impact: '粉丝数、关注数、总获赞、公开作品数' },
  { key: 'user.insights', label: '账号流量洞察', impact: '近 60 天粉丝增减、主页访问、互动率、受众画像与点击' },
  { key: 'video.list', label: '作品列表', impact: '公开作品文案、封面、链接、基础播放与互动' },
  { key: 'video.insights', label: '视频深度数据', impact: '触达、观看时长、完播率、流量来源与受众分布' },
  { key: 'comment.list', label: '评论读取', impact: '自有作品评论与回复列表' },
]);

const ACCOUNT_INSIGHT_EXTRA_SCOPES = Object.freeze([
  'user.info.username', 'user.info.profile', 'user.account.type', 'comment.list',
]);

/** `/business/get/` 40 个允许字段。 */
const ACCOUNT_BUSINESS_FIELDS = Object.freeze([
  // 档案
  { key: 'display_name', label: '昵称', group: 'profile', scope: 'user.info.basic' },
  { key: 'username', label: '用户名', group: 'profile', scope: 'user.info.username' },
  { key: 'profile_image', label: '头像', group: 'profile', scope: 'user.info.basic' },
  { key: 'bio_description', label: '个人简介', group: 'profile', scope: 'user.info.profile' },
  { key: 'profile_deep_link', label: '主页链接', group: 'profile', scope: 'user.info.profile' },
  { key: 'is_verified', label: '是否认证', group: 'profile', scope: 'user.info.profile' },
  { key: 'is_business_account', label: '是否企业号', group: 'profile', scope: 'user.account.type' },
  { key: 'has_advanced_access', label: '高级访问权限', group: 'profile', scope: 'user.info.basic' },
  // 统计
  { key: 'followers_count', label: '粉丝数', group: 'stats', scope: 'user.info.stats' },
  { key: 'following_count', label: '关注数', group: 'stats', scope: 'user.info.stats' },
  { key: 'total_likes', label: '总获赞', group: 'stats', scope: 'user.info.stats' },
  { key: 'videos_count', label: '公开作品数', group: 'stats', scope: 'user.info.stats' },
  // 日趋势 / 互动
  { key: 'daily_new_followers', label: '每日新增粉丝', group: 'trend', scope: 'user.insights' },
  { key: 'daily_lost_followers', label: '每日流失粉丝', group: 'trend', scope: 'user.insights' },
  { key: 'daily_total_followers', label: '每日净增粉丝', group: 'trend', scope: 'user.insights' },
  { key: 'followers_growth_rate', label: '粉丝增长率', group: 'trend', scope: 'user.insights' },
  { key: 'profile_views', label: '主页访问量', group: 'trend', scope: 'user.insights' },
  { key: 'unique_video_views', label: '视频独立观看人数', group: 'trend', scope: 'user.insights' },
  { key: 'video_views', label: '视频播放量', group: 'trend', scope: 'user.insights' },
  { key: 'likes', label: '点赞数', group: 'trend', scope: 'user.insights' },
  { key: 'comments', label: '评论数', group: 'trend', scope: 'user.insights' },
  { key: 'shares', label: '分享数', group: 'trend', scope: 'user.insights' },
  { key: 'average_views', label: '平均播放量', group: 'trend', scope: 'user.insights' },
  { key: 'average_likes', label: '平均点赞', group: 'trend', scope: 'user.insights' },
  { key: 'average_comments', label: '平均评论', group: 'trend', scope: 'user.insights' },
  { key: 'average_shares', label: '平均分享', group: 'trend', scope: 'user.insights' },
  { key: 'engagement_rate', label: '互动率', group: 'trend', scope: 'user.insights' },
  { key: 'engaged_audience', label: '互动受众数', group: 'trend', scope: 'user.insights' },
  { key: 'completion_rate', label: '完播率', group: 'trend', scope: 'user.insights' },
  // 受众与点击
  { key: 'audience_activity', label: '活跃受众', group: 'audience', scope: 'user.insights' },
  { key: 'audience_ages', label: '受众年龄', group: 'audience', scope: 'user.insights' },
  { key: 'audience_cities', label: '受众城市', group: 'audience', scope: 'user.insights' },
  { key: 'audience_countries', label: '受众国家', group: 'audience', scope: 'user.insights' },
  { key: 'audience_genders', label: '受众性别', group: 'audience', scope: 'user.insights' },
  { key: 'address_clicks', label: '地址点击', group: 'audience', scope: 'user.insights' },
  { key: 'app_download_clicks', label: '应用下载点击', group: 'audience', scope: 'user.insights' },
  { key: 'bio_link_clicks', label: '简介链接点击', group: 'audience', scope: 'user.insights' },
  { key: 'email_clicks', label: '邮箱点击', group: 'audience', scope: 'user.insights' },
  { key: 'lead_submissions', label: '线索提交', group: 'audience', scope: 'user.insights' },
  { key: 'phone_number_clicks', label: '电话点击', group: 'audience', scope: 'user.insights' },
]);

/** `/business/video/list/` 34 个允许字段。 */
const ACCOUNT_VIDEO_FIELDS = Object.freeze([
  { key: 'item_id', label: '作品ID', group: 'basic', scope: 'video.list' },
  { key: 'create_time', label: '发布时间', group: 'basic', scope: 'video.list' },
  { key: 'media_type', label: '媒体类型', group: 'basic', scope: 'video.list' },
  { key: 'is_ad', label: '仅广告投放', group: 'basic', scope: 'video.list' },
  { key: 'is_ai_generated', label: 'AI 生成', group: 'basic', scope: 'video.list' },
  { key: 'caption', label: '文案', group: 'basic', scope: 'video.list' },
  { key: 'share_url', label: '分享链接', group: 'basic', scope: 'video.list' },
  { key: 'embed_url', label: '嵌入播放链接', group: 'basic', scope: 'video.list' },
  { key: 'thumbnail_url', label: '封面图', group: 'basic', scope: 'video.list' },
  { key: 'video_duration', label: '时长(秒)', group: 'basic', scope: 'video.list' },
  { key: 'video_views', label: '播放量', group: 'metrics', scope: 'video.list' },
  { key: 'likes', label: '点赞', group: 'metrics', scope: 'video.list' },
  { key: 'comments', label: '评论', group: 'metrics', scope: 'video.list' },
  { key: 'shares', label: '分享', group: 'metrics', scope: 'video.list' },
  { key: 'reach', label: '触达人数', group: 'deep', scope: 'video.insights' },
  { key: 'profile_views', label: '主页访问量', group: 'deep', scope: 'video.insights' },
  { key: 'total_time_watched', label: '总观看时长', group: 'deep', scope: 'video.insights' },
  { key: 'average_time_watched', label: '平均观看时长', group: 'deep', scope: 'video.insights' },
  { key: 'full_video_watched_rate', label: '完播率', group: 'deep', scope: 'video.insights' },
  { key: 'video_view_retention', label: '观看留存', group: 'deep', scope: 'video.insights' },
  { key: 'engagement_likes', label: '互动点赞', group: 'deep', scope: 'video.insights' },
  { key: 'favorites', label: '收藏', group: 'deep', scope: 'video.insights' },
  { key: 'new_followers', label: '带来新粉', group: 'deep', scope: 'video.insights' },
  { key: 'audience_cities', label: '受众城市', group: 'deep', scope: 'video.insights' },
  { key: 'audience_countries', label: '受众国家', group: 'deep', scope: 'video.insights' },
  { key: 'audience_genders', label: '受众性别', group: 'deep', scope: 'video.insights' },
  { key: 'audience_types', label: '受众类型', group: 'deep', scope: 'video.insights' },
  { key: 'impression_sources', label: '流量来源', group: 'deep', scope: 'video.insights' },
  { key: 'website_clicks', label: '网站点击', group: 'deep', scope: 'video.insights' },
  { key: 'address_clicks', label: '地址点击', group: 'deep', scope: 'video.insights' },
  { key: 'app_download_clicks', label: '应用下载点击', group: 'deep', scope: 'video.insights' },
  { key: 'email_clicks', label: '邮箱点击', group: 'deep', scope: 'video.insights' },
  { key: 'lead_submissions', label: '线索提交', group: 'deep', scope: 'video.insights' },
  { key: 'phone_number_clicks', label: '电话点击', group: 'deep', scope: 'video.insights' },
]);

const ACCOUNT_COMMENT_ENDPOINTS = Object.freeze([
  { key: 'comments', label: '评论列表', path: '/business/comment/list/', scope: 'comment.list' },
  { key: 'replies', label: '评论回复列表', path: '/business/comment/reply/list/', scope: 'comment.list' },
]);

const COMMENT_SCOPE = 'comment.list';

function normalizeScopes(scopes) {
  if (Array.isArray(scopes)) return scopes.map(item => String(item).trim()).filter(Boolean);
  return String(scopes || '').split(/[,\s]+/).map(item => item.trim()).filter(Boolean);
}

function grantedFields(fields, scopes) {
  const allow = new Set(normalizeScopes(scopes));
  return fields.filter(field => allow.has(field.scope)).map(field => field.key);
}

function missingFields(fields, scopes) {
  const allow = new Set(normalizeScopes(scopes));
  return fields.filter(field => !allow.has(field.scope)).map(field => field.key);
}

function describeAccountScopes(scopes) {
  const normalized = normalizeScopes(scopes);
  const allow = new Set(normalized);
  const allScopes = ACCOUNT_SCOPE_DEFS.map(item => item.key);
  return {
    grantedScopes: allScopes.filter(key => allow.has(key)),
    missingScopes: allScopes.filter(key => !allow.has(key)),
    extraMissingScopes: ACCOUNT_INSIGHT_EXTRA_SCOPES.filter(key => !allow.has(key)),
    commentScopeGranted: allow.has(COMMENT_SCOPE),
    grantedBusinessFields: grantedFields(ACCOUNT_BUSINESS_FIELDS, normalized),
    missingBusinessFields: missingFields(ACCOUNT_BUSINESS_FIELDS, normalized),
    grantedVideoFields: grantedFields(ACCOUNT_VIDEO_FIELDS, normalized),
    missingVideoFields: missingFields(ACCOUNT_VIDEO_FIELDS, normalized),
  };
}

module.exports = {
  ACCOUNT_BUSINESS_FIELDS,
  ACCOUNT_COMMENT_ENDPOINTS,
  ACCOUNT_INSIGHT_EXTRA_SCOPES,
  ACCOUNT_SCOPE_DEFS,
  ACCOUNT_VIDEO_FIELDS,
  COMMENT_SCOPE,
  describeAccountScopes,
  grantedFields,
  missingFields,
  normalizeScopes,
};
