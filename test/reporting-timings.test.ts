import test from 'node:test';
import assert from 'node:assert/strict';
import {Graph} from '../src/common/graph';
import {changeReportingTimings,resolveSchedule,timingResult,validateTiming} from '../src/modules/workflows/reporting-timings';
import {zonedTime} from '../src/common/clock';
import {attendance} from '../src/modules/workflows/workflow.service';
import {today} from '../src/common/graph';

const admin={id:'admin',organizationId:'org',employeeId:null,roleCode:'Admin',fullName:'Admin Actor'};
const employee:any={id:'emp-1',kind:'employees',version:1,active:true,deletedAt:null,parentId:null,ownerId:null,code:null,createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z',createdBy:'admin',updatedBy:'admin',fullName:'Ada Employee',roleId:'member',officeId:'office'};
const graph=(rows:any[]=[],timezone='Asia/Kolkata')=>new Graph(rows,admin,timezone);

test('resolves schedules by employee and effective date, retaining old versions',()=>{
 const rows=[{employeeId:'emp-1',effectiveFrom:'2026-01-01',startTime:'09:30'},{employeeId:'emp-1',effectiveFrom:'2026-03-01',startTime:'08:30'},{employeeId:'emp-2',effectiveFrom:'2026-01-01',startTime:'11:00'}];
 assert.equal(resolveSchedule(rows,'emp-1','2026-02-28').startTime,'09:30');
 assert.equal(resolveSchedule(rows,'emp-1','2026-03-01').startTime,'08:30');
 assert.equal(resolveSchedule(rows,'emp-2','2026-02-01').startTime,'11:00');
});

test('shared timing calculation honors exact grace and shift-end boundaries in organisation timezone',()=>{
 const g=graph();const schedule={startTime:'09:30',endTime:'18:30',graceMinutes:15};
 const atGrace=timingResult(g,schedule,'2026-12-14','2026-12-14T04:15:00.000Z','2026-12-14T13:00:00.000Z');
 assert.equal(atGrace.late,false);assert.equal(atGrace.lateMinutes,15);assert.equal(atGrace.earlyLeave,false);assert.equal(atGrace.earlyLeaveMinutes,0);
 const afterGrace=timingResult(g,schedule,'2026-12-14','2026-12-14T04:15:01.000Z','2026-12-14T12:59:59.000Z');
 assert.equal(afterGrace.late,true);assert.equal(afterGrace.earlyLeave,true);assert.equal(afterGrace.earlyLeaveMinutes,1);
});

test('overnight end is resolved on the next local calendar day',()=>{
 const g=graph([], 'Asia/Kolkata');const result=timingResult(g,{startTime:'22:00',endTime:'06:00',graceMinutes:0},'2026-12-14','2026-12-14T16:30:00.000Z','2026-12-15T00:30:00.000Z');
 assert.equal(result.endAt,'2026-12-15T00:30:00.000Z');assert.equal(result.earlyLeave,false);
});

test('schedule instants follow daylight-saving changes in the organisation timezone',()=>{
 assert.equal(zonedTime('2026-01-15','09:30','America/New_York'),'2026-01-15T14:30:00.000Z');
 assert.equal(zonedTime('2026-07-15','09:30','America/New_York'),'2026-07-15T13:30:00.000Z');
});

test('attendance consumes the same late and early-leave calculation as the checker',()=>{
 const date=today('Asia/Kolkata'),person={...employee};
 const schedule:any={id:'schedule',kind:'reporting-timings',employeeId:person.id,ownerId:person.id,effectiveFrom:'2000-01-01',startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[0,1,2,3,4,5,6],version:1,active:true,deletedAt:null,parentId:null,code:null,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',createdBy:'admin',updatedBy:'admin'};
 const checkIn={...schedule,id:'in',kind:'attendance',employeeId:person.id,date,type:'check-in',createdAt:zonedTime(date,'09:46','Asia/Kolkata')};
 const checkOut={...schedule,id:'out',kind:'attendance',employeeId:person.id,date,type:'check-out',createdAt:zonedTime(date,'18:29','Asia/Kolkata')};
 const g=graph([person,schedule,checkIn,checkOut]);const result=attendance(g,person,date);
 assert.equal(result.status,'late');assert.equal(result.lateMinutes,16);assert.equal(result.earlyLeaveMinutes,1);
});

test('bulk changes merge selected values, preserve history, and create one notification per employee',()=>{
 const old={...employee};const existing:any={...employee,id:'timing-1',kind:'reporting-timings',code:'ADMIN',employeeId:'emp-1',ownerId:'emp-1',effectiveFrom:'2026-01-01',startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[1,2,3,4,5,6]};
 const g=graph([old,existing]);
 const result=changeReportingTimings(g,'2026-12-14',[{employeeId:'emp-1',version:1,changes:{startTime:'08:30'}}]);
 assert.equal(result.updated,1);assert.equal(g.list('reporting-timings').length,2);
 const created=g.list('reporting-timings').find((row)=>row.effectiveFrom==='2026-12-14');
 assert.equal(created?.startTime,'08:30');assert.equal(created?.endTime,'18:30');assert.equal(created?.graceMinutes,15);
 assert.equal(created?.code,null,'new schedule versions must not copy the source resource code');
 assert.equal(g.list('notifications').length,1);assert.equal(g.events.filter((event)=>event.actionCode==='timing-change').length,1);
});

test('an existing effective-date schedule is updated in place without reusing its source code',()=>{
 const current:any={...employee,id:'timing-1',kind:'reporting-timings',code:'ADMIN',employeeId:'emp-1',ownerId:'emp-1',effectiveFrom:'2026-12-15',startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[1,2,3,4,5,6],version:1};
 const g=graph([{...employee},current]);
 changeReportingTimings(g,'2026-12-15',[{employeeId:'emp-1',version:1,changes:{startTime:'09:00'}}]);
 const updated=g.list('reporting-timings').filter((row)=>row.employeeId==='emp-1'&&row.effectiveFrom==='2026-12-15');
 assert.equal(updated.length,1);assert.equal(updated[0].id,'timing-1');assert.equal(updated[0].startTime,'09:00');assert.equal(updated[0].code,'ADMIN');
});

test('multi-person bulk updates preserve each person’s unchecked values',()=>{
 const second={...employee,id:'emp-2',fullName:'Bea Employee'};
 const firstSchedule:any={...employee,id:'timing-1',kind:'reporting-timings',employeeId:'emp-1',ownerId:'emp-1',effectiveFrom:'2026-01-01',startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[1,2,3,4,5,6]};
 const secondSchedule:any={...employee,id:'timing-2',kind:'reporting-timings',employeeId:'emp-2',ownerId:'emp-2',effectiveFrom:'2026-01-01',startTime:'08:00',endTime:'17:00',graceMinutes:5,workingDays:[1,2,3,4,5]};
 const g=graph([{...employee},second,firstSchedule,secondSchedule]);
 changeReportingTimings(g,'2026-12-14',[{employeeId:'emp-1',version:1,changes:{startTime:'10:00'}},{employeeId:'emp-2',version:1,changes:{startTime:'10:00'}}]);
 const a=g.list('reporting-timings').find((row)=>row.employeeId==='emp-1'&&row.effectiveFrom==='2026-12-14');
 const b=g.list('reporting-timings').find((row)=>row.employeeId==='emp-2'&&row.effectiveFrom==='2026-12-14');
 assert.equal(a?.endTime,'18:30');assert.equal(a?.graceMinutes,15);assert.deepEqual(a?.workingDays,[1,2,3,4,5,6]);
 assert.equal(b?.endTime,'17:00');assert.equal(b?.graceMinutes,5);assert.deepEqual(b?.workingDays,[1,2,3,4,5]);
});

test('stale versions and invalid shifts are rejected',()=>{
 const g=graph([{...employee},{...employee,id:'timing-1',kind:'reporting-timings',employeeId:'emp-1',ownerId:'emp-1',effectiveFrom:'2026-01-01',startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[1,2,3,4,5,6]}]);
 assert.throws(()=>changeReportingTimings(g,'2026-12-14',[{employeeId:'emp-1',version:0,changes:{graceMinutes:20}}]),/changed/);
 assert.throws(()=>validateTiming({startTime:'09:30',endTime:'09:30',graceMinutes:15,workingDays:[1]}),/Shift must/);
 assert.throws(()=>validateTiming({startTime:'09:30',endTime:'18:30',graceMinutes:181,workingDays:[1]}),/Grace minutes/);
 assert.throws(()=>validateTiming({startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[1,1]}),/working days/);
});

test('a second editor using the pre-create version conflicts on the same effective date',()=>{
 const g=graph([{...employee},{...employee,id:'timing-1',kind:'reporting-timings',employeeId:'emp-1',ownerId:'emp-1',effectiveFrom:'2026-01-01',startTime:'09:30',endTime:'18:30',graceMinutes:15,workingDays:[1,2,3,4,5,6],version:1}]);
 changeReportingTimings(g,'2026-12-14',[{employeeId:'emp-1',version:1,changes:{startTime:'08:30'}}]);
 const saved=g.list('reporting-timings').find((row)=>row.effectiveFrom==='2026-12-14');assert.equal(saved?.version,2);
 assert.throws(()=>changeReportingTimings(g,'2026-12-14',[{employeeId:'emp-1',version:1,changes:{startTime:'07:30'}}]),/changed/);
});
