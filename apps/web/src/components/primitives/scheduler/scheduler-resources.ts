import type { SchedulerResource } from "./scheduler-resource-types";

/** Resources for the planner and the event dialog (placeholder until real resources arrive). */
export const INITIAL_RESOURCES: SchedulerResource[] = [
  // Workshop branch
  { id: "workshop", name: "Workshop Floor", description: "Central workshop & mechanics floor" },
  { id: "mechanics", name: "Mechanics Team", parentId: "workshop", expanded: true },
  {
    id: "mech-a",
    name: "Mechanic A (Senior)",
    description: "Senior Diagnostic tech",
    color: "#4f46e5",
    parentId: "mechanics",
  },
  {
    id: "mech-b",
    name: "Mechanic B (Junior)",
    description: "Service & brakes expert",
    color: "#10b981",
    parentId: "mechanics",
  },
  {
    id: "mech-c",
    name: "Mechanic C",
    description: "Apprentice support assistant",
    color: "#06b6d4",
    parentId: "mechanics",
  },

  { id: "bays", name: "Repair Bays", parentId: "workshop", expanded: true },
  {
    id: "bay-1",
    name: "Bay 1 (Heavy Lift)",
    description: "Tire & chassis service lift",
    color: "#f97316",
    parentId: "bays",
  },
  {
    id: "bay-2",
    name: "Bay 2 (Alignment)",
    description: "Laser wheel alignment hub",
    color: "#f59e0b",
    parentId: "bays",
  },
  {
    id: "bay-3",
    name: "Bay 3 (Diagnostics)",
    description: "Standard engine diagnostics",
    color: "#d946ef",
    parentId: "bays",
  },

  // Warehouse branch
  { id: "warehouse", name: "Warehouse Logistics", description: "Storage zones & cargo bays" },
  { id: "forklifts", name: "Forklifts / Vehicles", parentId: "warehouse", expanded: false },
  {
    id: "forklift-1",
    name: "Forklift #1 (Toyota)",
    description: "High lift 2.5T mechanical lift",
    color: "#14b8a6",
    parentId: "forklifts",
  },
  {
    id: "forklift-2",
    name: "Forklift #2 (Yale)",
    description: "Electric narrow aisle driver",
    color: "#0ea5e9",
    parentId: "forklifts",
  },

  { id: "docks", name: "Loading Docks", parentId: "warehouse", expanded: true },
  {
    id: "dock-a",
    name: "Dock A (Receiving)",
    description: "Incoming material ingest dock",
    color: "#f43f5e",
    parentId: "docks",
  },
  {
    id: "dock-b",
    name: "Dock B (Shipping)",
    description: "Outgoing dispatch dock",
    color: "#8b5cf6",
    parentId: "docks",
  },

  // Meeting rooms
  { id: "office", name: "Office & Meeting Rooms", description: "Co-working and sync spaces" },
  {
    id: "room-a",
    name: "Room A (Boardroom)",
    description: "AV projection screen, seats 12",
    color: "#3b82f6",
    parentId: "office",
  },
  {
    id: "room-b",
    name: "Room B (Huddle)",
    description: "Interactive whiteboard, seats 4",
    color: "#a855f7",
    parentId: "office",
  },
];
