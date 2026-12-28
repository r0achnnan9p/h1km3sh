/**
 * 定时导出计划的 Console_API（原 /api/schedules 迁移而来）。
 *
 * 计划仍存 data/schedules.json，经 schedule-store 原子写入；scheduler 每分钟重读文件，
 * 所以这里改完无需重启服务。会话、同源与 CSRF 由网关按 console-routes.js 清单校验。
 */

import { ApiError } from './api-errors.js';
import { getSchedules, updateSchedule } from './schedule-store.js';

const CLOCK_PATTERN = /^(\d{1,2}):([0-5]\d)$/;
const toMinutes = (v) => {
  const m = CLOCK_PATTERN.exec(String(v));
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};

/**
 * 校验计划字段。只校验传入的字段，跨字段规则只在两端都有值时生效；
 * 部分更新须另用合并后的时间三元组再校验一次（见 PUT 处理器）。
 * @returns {string|null} 中文错误说明；合法时返回 null
 */
export function validateScheduleFields(fields) {
  for (const key of ['startTime', 'endTime', 'runAt']) {
    if (fields[key] === undefined) continue;
    const m = CLOCK_PATTERN.exec(String(fields[key]));
    // 格式对还不够，25:99 这种「长得像时间但不是时间」的值必须拦掉，
    // 否则 scheduler 的 isDue 会拿它做比较，计划永远不触发
    if (!m || Number(m[1]) > 23) return `${key} 格式应为 HH:MM（0–23:0–59）`;
  }
  // 结束必须晚于开始，否则 durationSeconds ≤ 0，scheduler 每次触发都会失败；
  // 触发点不能在区间结束前——那时录像还没录完，导出必然被「结束时间晚于当前时间」拦下
  if (fields.startTime !== undefined && fields.endTime !== undefined
    && toMinutes(fields.endTime) <= toMinutes(fields.startTime)) {
    return '结束时间必须晚于开始时间';
  }
  if (fields.endTime !== undefined && fields.runAt !== undefined
    && toMinutes(fields.runAt) < toMinutes(fields.endTime)) {
    return '触发时间应不早于结束时间（否则触发时录像还没录完）';
  }
  if (fields.enabled !== undefined && typeof fields.enabled !== 'boolean') return 'enabled 必须是布尔值';
  if (fields.channel !== undefined && fields.channel !== null
    && !/^\d{1,8}$/.test(String(fields.channel))) {
    return 'channel 格式不正确';
  }
  if (fields.retentionDays !== undefined
    && (!Number.isInteger(fields.retentionDays) || fields.retentionDays < 1 || fields.retentionDays > 365)) {
    return 'retentionDays 必须是 1–365 的整数';
  }
  if (fields.method !== undefined && !['auto', 'rtspclip', 'mp4download'].includes(fields.method)) {
    return 'method 可选 auto / rtspclip / mp4download';
  }
  return null;
}

export function mountConsoleSchedules(app, { list = getSchedules, update = updateSchedule } = {}) {
  app.get('/console/api/schedules', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ success: true, schedules: list() });
  });

  app.put('/console/api/schedules/:id', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const body = req.body === undefined ? {} : req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ApiError(400, 'BAD_REQUEST', '请求体必须是 JSON 对象');
    }
    let invalid = validateScheduleFields(body);
    if (invalid) throw new ApiError(400, 'BAD_REQUEST', invalid);
    // 只改一端时间也可能与磁盘上的另一端冲突，落盘前按合并后的记录校验。
    // 不涉及时间的修改（如停用）不受旧记录影响。
    const timeKeys = ['startTime', 'endTime', 'runAt'];
    if (timeKeys.some(key => body[key] !== undefined)) {
      const current = list().find(schedule => schedule.id === req.params.id);
      if (!current) throw new ApiError(404, 'NOT_FOUND', '计划不存在');
      invalid = validateScheduleFields(Object.fromEntries(timeKeys.map(key => [key, body[key] ?? current[key]])));
      if (invalid) throw new ApiError(400, 'BAD_REQUEST', invalid);
    }
    const updated = update(req.params.id, body);
    if (!updated) throw new ApiError(404, 'NOT_FOUND', '计划不存在');
    res.json({ success: true, schedule: updated });
  });
}
