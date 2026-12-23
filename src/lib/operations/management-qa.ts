// Static, public-safe synthetic QA snapshot. Verified against createManagementHandler
// in logistics-flow-e2e.test.ts. Never label these numbers as customer/live data.
export const QA_MANAGEMENT_SNAPSHOT={
 siteId:'sa',from:'2026-12-23',to:'2026-12-23',
 operational:{active_people:1,attendance_in:1,attendance_out:1,break_start:1,break_end:1,opportunities_open:0,opportunities_won:1,orders_open:1,orders_closed:0,orders_blocked:0,positions_on_hand:1,positions_reserved:0,shipments_dispatched:1,shipments_pending_delivery:0,shipments_unresolved_shortage:0},
 finance:[{currency:'CLP',receivableDueMinor:'3300',payableDueMinor:'0',pendingPayableMinor:'0',cashNetMinor:'1200',unmatchedCashMinor:'0',unmatchedEventMinor:'0'}],
 basis:'Attendance UTC received dates; financial civil dates and current approvals; other counts current. Separate source snapshots, no payroll or personal details.'
}
