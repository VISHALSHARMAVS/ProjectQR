import { describe, expect, it } from 'vitest';
import { alertStage, DEFAULT_ALERT_TIMINGS, readAlertTimings, alertTimingsSchema, preparationDue, isCurrentVisit, receivesAlert } from './operationalAlerts.js';
describe('Mesa operational alert rules', () => {
  it('fires unaccepted order at 2/4/5 minutes and repeats at 10', () => {
    const t = DEFAULT_ALERT_TIMINGS.unaccepted;
    expect(alertStage(1.99,t)).toBeNull();
    expect(alertStage(2,t)).toEqual({level:'initial',sequence:1});
    expect(alertStage(4,t)).toEqual({level:'reminder',sequence:2});
    expect(alertStage(5,t)).toEqual({level:'critical',sequence:3});
    expect(alertStage(10,t)?.sequence).toBe(4);
  });
  it('rings for cleaning immediately and escalates at 8', () => {
    const t = DEFAULT_ALERT_TIMINGS.clearing;
    expect(alertStage(0,t)?.sequence).toBe(1);
    expect(alertStage(5,t)?.sequence).toBe(2);
    expect(alertStage(8,t)?.level).toBe('critical');
  });
  it('uses extended ETA exactly once and ignores missing ETA', () => {
    expect(preparationDue(new Date(0),15)).toBe(900000);
    expect(preparationDue(new Date(0),null)).toBeNull();
    expect(alertStage(-0.01,DEFAULT_ALERT_TIMINGS.preparation)).toBeNull();
    expect(alertStage(0,DEFAULT_ALERT_TIMINGS.preparation)?.sequence).toBe(1);
  });
  it('rejects invalid settings, supports legacy restaurants and customized timings', () => {
    expect(readAlertTimings(undefined)).toEqual(DEFAULT_ALERT_TIMINGS);
    expect(alertTimingsSchema.safeParse({...DEFAULT_ALERT_TIMINGS,clearing:[5,4,8]}).success).toBe(false);
    expect(alertTimingsSchema.safeParse({...DEFAULT_ALERT_TIMINGS,unaccepted:[0,1,2]}).success).toBe(false);
    expect(readAlertTimings({...DEFAULT_ALERT_TIMINGS,clearing:[1,3,6]}).clearing).toEqual([1,3,6]);
  });
  it('does not resurrect prior visits and routes by role', () => {
    expect(isCurrentVisit({visitId:'old',createdAt:new Date(1)},{currentVisitId:'new'})).toBe(false);
    expect(isCurrentVisit({createdAt:new Date(1)},{clearedAt:new Date(2)})).toBe(false);
    expect(receivesAlert('kitchen','clearing')).toBe(false);
    expect(receivesAlert('waiter','preparation')).toBe(false);
    expect(receivesAlert('manager','clearing')).toBe(true);
  });
});
