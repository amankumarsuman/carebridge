import type {
  DashboardCell,
  DashboardData,
  DashboardDataSource,
  Portal,
} from "@carebridge/contracts";
import type { MessageKey } from "@carebridge/i18n";

type Data = DashboardData<MessageKey>;
type Cell = DashboardCell<MessageKey>;

const text = (value: string): Cell => ({ kind: "text", value });
const status = (labelKey: MessageKey, tone: Extract<Cell, { kind: "status" }>["tone"]): Cell => ({
  kind: "status",
  labelKey,
  tone,
});

/** Builds an ISO timestamp relative to `now` so the demo never looks stale. */
function at(now: Date, offsetMinutes: number): string {
  return new Date(now.getTime() + offsetMinutes * 60_000).toISOString();
}
const datetime = (now: Date, offsetMinutes: number): Cell => ({
  kind: "datetime",
  value: at(now, offsetMinutes),
});

function patient(now: Date): Data {
  return {
    portal: "patient",
    stats: [
      { id: "upcoming", labelKey: "stat.upcomingAppointments", value: 2 },
      { id: "rx", labelKey: "stat.activePrescriptions", value: 3 },
      { id: "labs", labelKey: "stat.pendingLabResults", value: 1 },
      { id: "team", labelKey: "stat.careTeam", value: 4 },
    ],
    table: {
      titleKey: "table.upcomingAppointments",
      columns: [
        { key: "date", labelKey: "col.date" },
        { key: "provider", labelKey: "col.provider" },
        { key: "type", labelKey: "col.type" },
        { key: "status", labelKey: "col.status" },
      ],
      rows: [
        {
          id: "a1",
          cells: {
            date: datetime(now, 60 * 20),
            provider: text("Dr. Daniel Alvarez"),
            type: text("Annual check-up"),
            status: status("status.confirmed", "success"),
          },
        },
        {
          id: "a2",
          cells: {
            date: datetime(now, 60 * 24 * 6),
            provider: text("Dr. Sofia Lindqvist"),
            type: text("Dermatology follow-up"),
            status: status("status.pending", "warning"),
          },
        },
      ],
    },
    trend: {
      titleKey: "trend.visitsPerMonth",
      points: [
        ["Jan", 1],
        ["Feb", 0],
        ["Mar", 2],
        ["Apr", 1],
        ["May", 1],
        ["Jun", 3],
      ].map(([label, value]) => ({ label: String(label), value: Number(value) })),
    },
    activity: [
      {
        id: "e1",
        messageKey: "activity.labResultReady",
        params: { test: "Lipid panel" },
        at: at(now, -90),
      },
      {
        id: "e2",
        messageKey: "activity.prescriptionRefilled",
        params: { medication: "Atorvastatin 20 mg" },
        at: at(now, -60 * 26),
      },
      {
        id: "e3",
        messageKey: "activity.appointmentConfirmed",
        params: { provider: "Dr. Daniel Alvarez" },
        at: at(now, -60 * 50),
      },
    ],
  };
}

function physician(now: Date): Data {
  return {
    portal: "physician",
    stats: [
      {
        id: "today",
        labelKey: "stat.appointmentsToday",
        value: 12,
        delta: { direction: "up", text: "+2", tone: "neutral" },
      },
      {
        id: "patients",
        labelKey: "stat.activePatients",
        value: 248,
        delta: { direction: "up", text: "+6", tone: "success" },
      },
      { id: "labs", labelKey: "stat.pendingLabReviews", value: 7 },
      { id: "renewals", labelKey: "stat.renewalRequests", value: 5 },
    ],
    table: {
      titleKey: "table.todaySchedule",
      columns: [
        { key: "time", labelKey: "col.time" },
        { key: "patient", labelKey: "col.patient" },
        { key: "type", labelKey: "col.type" },
        { key: "status", labelKey: "col.status" },
      ],
      rows: [
        {
          id: "s1",
          cells: {
            time: datetime(now, -45),
            patient: text("Maya Okafor"),
            type: text("Annual check-up"),
            status: status("status.completed", "success"),
          },
        },
        {
          id: "s2",
          cells: {
            time: datetime(now, 0),
            patient: text("Jonas Weber"),
            type: text("Hypertension review"),
            status: status("status.inProgress", "info"),
          },
        },
        {
          id: "s3",
          cells: {
            time: datetime(now, 30),
            patient: text("Lucía Fernández"),
            type: text("Vaccination"),
            status: status("status.checkedIn", "info"),
          },
        },
        {
          id: "s4",
          cells: {
            time: datetime(now, 75),
            patient: text("Kwame Mensah"),
            type: text("Diabetes follow-up"),
            status: status("status.scheduled", "neutral"),
          },
        },
      ],
    },
    trend: {
      titleKey: "trend.patientsSeenPerDay",
      points: [
        ["Mon", 14],
        ["Tue", 11],
        ["Wed", 16],
        ["Thu", 12],
        ["Fri", 9],
      ].map(([label, value]) => ({ label: String(label), value: Number(value) })),
    },
    activity: [
      {
        id: "e1",
        messageKey: "activity.labResultReceived",
        params: { test: "HbA1c", patient: "Kwame Mensah" },
        at: at(now, -20),
      },
      {
        id: "e2",
        messageKey: "activity.appointmentBooked",
        params: { patient: "Ingrid Solberg" },
        at: at(now, -75),
      },
      {
        id: "e3",
        messageKey: "activity.renewalRequested",
        params: { patient: "Jonas Weber", medication: "Amlodipine 5 mg" },
        at: at(now, -180),
      },
    ],
  };
}

function laboratory(now: Date): Data {
  return {
    portal: "laboratory",
    stats: [
      {
        id: "orders",
        labelKey: "stat.ordersToday",
        value: 34,
        delta: { direction: "up", text: "+5", tone: "neutral" },
      },
      { id: "samples", labelKey: "stat.samplesAwaiting", value: 9 },
      { id: "verify", labelKey: "stat.resultsToVerify", value: 6 },
      { id: "urgent", labelKey: "stat.urgentOrders", value: 2 },
    ],
    table: {
      titleKey: "table.orderQueue",
      columns: [
        { key: "order", labelKey: "col.order" },
        { key: "patient", labelKey: "col.patient" },
        { key: "test", labelKey: "col.test" },
        { key: "priority", labelKey: "col.priority" },
        { key: "status", labelKey: "col.status" },
      ],
      rows: [
        {
          id: "o1",
          cells: {
            order: text("LAB-2041"),
            patient: text("Kwame Mensah"),
            test: text("HbA1c"),
            priority: status("status.urgent", "danger"),
            status: status("status.inProgress", "info"),
          },
        },
        {
          id: "o2",
          cells: {
            order: text("LAB-2042"),
            patient: text("Maya Okafor"),
            test: text("Lipid panel"),
            priority: status("status.routine", "neutral"),
            status: status("status.completed", "success"),
          },
        },
        {
          id: "o3",
          cells: {
            order: text("LAB-2043"),
            patient: text("Ingrid Solberg"),
            test: text("Thyroid panel"),
            priority: status("status.routine", "neutral"),
            status: status("status.pending", "warning"),
          },
        },
        {
          id: "o4",
          cells: {
            order: text("LAB-2044"),
            patient: text("Jonas Weber"),
            test: text("Basic metabolic panel"),
            priority: status("status.urgent", "danger"),
            status: status("status.pending", "warning"),
          },
        },
      ],
    },
    trend: {
      titleKey: "trend.testsPerDay",
      points: [
        ["Mon", 118],
        ["Tue", 131],
        ["Wed", 124],
        ["Thu", 140],
        ["Fri", 97],
      ].map(([label, value]) => ({ label: String(label), value: Number(value) })),
    },
    activity: [
      {
        id: "e1",
        messageKey: "activity.urgentOrderReceived",
        params: { order: "LAB-2044" },
        at: at(now, -12),
      },
      {
        id: "e2",
        messageKey: "activity.sampleReceived",
        params: { order: "LAB-2041" },
        at: at(now, -55),
      },
      {
        id: "e3",
        messageKey: "activity.resultVerified",
        params: { order: "LAB-2042" },
        at: at(now, -130),
      },
    ],
  };
}

function pharmacy(now: Date): Data {
  return {
    portal: "pharmacy",
    stats: [
      { id: "queue", labelKey: "stat.prescriptionQueue", value: 18 },
      { id: "ready", labelKey: "stat.readyForPickup", value: 7 },
      { id: "stock", labelKey: "stat.lowStockItems", value: 4 },
      {
        id: "dispensed",
        labelKey: "stat.dispensedToday",
        value: 41,
        delta: { direction: "up", text: "+8", tone: "success" },
      },
    ],
    table: {
      titleKey: "table.prescriptionQueue",
      columns: [
        { key: "rx", labelKey: "col.prescription" },
        { key: "patient", labelKey: "col.patient" },
        { key: "medication", labelKey: "col.medication" },
        { key: "status", labelKey: "col.status" },
      ],
      rows: [
        {
          id: "r1",
          cells: {
            rx: text("RX-7710"),
            patient: text("Maya Okafor"),
            medication: text("Atorvastatin 20 mg"),
            status: status("status.ready", "success"),
          },
        },
        {
          id: "r2",
          cells: {
            rx: text("RX-7711"),
            patient: text("Jonas Weber"),
            medication: text("Amlodipine 5 mg"),
            status: status("status.pending", "warning"),
          },
        },
        {
          id: "r3",
          cells: {
            rx: text("RX-7712"),
            patient: text("Lucía Fernández"),
            medication: text("Amoxicillin 500 mg"),
            status: status("status.inProgress", "info"),
          },
        },
        {
          id: "r4",
          cells: {
            rx: text("RX-7709"),
            patient: text("Kwame Mensah"),
            medication: text("Metformin 850 mg"),
            status: status("status.dispensed", "neutral"),
          },
        },
      ],
    },
    trend: {
      titleKey: "trend.dispensedPerDay",
      points: [
        ["Mon", 52],
        ["Tue", 47],
        ["Wed", 58],
        ["Thu", 44],
        ["Fri", 41],
      ].map(([label, value]) => ({ label: String(label), value: Number(value) })),
    },
    activity: [
      {
        id: "e1",
        messageKey: "activity.prescriptionReceived",
        params: { order: "RX-7712" },
        at: at(now, -15),
      },
      {
        id: "e2",
        messageKey: "activity.stockLow",
        params: { medication: "Amoxicillin 500 mg" },
        at: at(now, -100),
      },
      {
        id: "e3",
        messageKey: "activity.prescriptionDispensed",
        params: { order: "RX-7709" },
        at: at(now, -190),
      },
    ],
  };
}

function superAdmin(now: Date): Data {
  return {
    portal: "super_admin",
    stats: [
      {
        id: "orgs",
        labelKey: "stat.organizations",
        value: 24,
        delta: { direction: "up", text: "+3", tone: "success" },
      },
      { id: "users", labelKey: "stat.activeUsers", value: 1280 },
      { id: "approvals", labelKey: "stat.pendingApprovals", value: 3 },
      { id: "uptime", labelKey: "stat.apiUptime", value: "99.98%" },
    ],
    table: {
      titleKey: "table.recentOrganizations",
      columns: [
        { key: "org", labelKey: "col.organization" },
        { key: "type", labelKey: "col.type" },
        { key: "users", labelKey: "col.users" },
        { key: "status", labelKey: "col.status" },
      ],
      rows: [
        {
          id: "g1",
          cells: {
            org: text("Harbor Point Clinic"),
            type: status("orgType.clinic", "neutral"),
            users: text("18"),
            status: status("status.pendingApproval", "warning"),
          },
        },
        {
          id: "g2",
          cells: {
            org: text("Summit Labs"),
            type: status("orgType.laboratory", "neutral"),
            users: text("9"),
            status: status("status.active", "success"),
          },
        },
        {
          id: "g3",
          cells: {
            org: text("Willow Pharmacy"),
            type: status("orgType.pharmacy", "neutral"),
            users: text("6"),
            status: status("status.active", "success"),
          },
        },
        {
          id: "g4",
          cells: {
            org: text("Lakeside Medical Group"),
            type: status("orgType.clinic", "neutral"),
            users: text("31"),
            status: status("status.suspended", "danger"),
          },
        },
      ],
    },
    trend: {
      titleKey: "trend.newUsersPerWeek",
      points: [
        ["W1", 22],
        ["W2", 31],
        ["W3", 27],
        ["W4", 38],
        ["W5", 44],
        ["W6", 41],
      ].map(([label, value]) => ({ label: String(label), value: Number(value) })),
    },
    activity: [
      {
        id: "e1",
        messageKey: "activity.organizationRegistered",
        params: { name: "Harbor Point Clinic" },
        at: at(now, -40),
      },
      {
        id: "e2",
        messageKey: "activity.organizationApproved",
        params: { name: "Summit Labs" },
        at: at(now, -60 * 22),
      },
      {
        id: "e3",
        messageKey: "activity.auditExportCompleted",
        params: { name: "AUD-0412" },
        at: at(now, -60 * 30),
      },
    ],
  };
}

const BUILDERS: Record<Portal, (now: Date) => Data> = {
  patient,
  physician,
  laboratory,
  pharmacy,
  super_admin: superAdmin,
};

export function buildDemoDashboard(portal: Portal, now: Date = new Date()): Data {
  return BUILDERS[portal](now);
}

export function createDemoDashboardSource(): DashboardDataSource<MessageKey> {
  return {
    kind: "demo",
    load: (portal) => Promise.resolve(buildDemoDashboard(portal)),
  };
}
