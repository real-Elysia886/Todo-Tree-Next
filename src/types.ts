export * from '../core/protocol';

export interface PriorityStats {
    P0: number;
    P1: number;
    P2: number;
    P3: number;
    none: number;
}

export interface DashboardStats {
    total: number;
    fileCount: number;
    byTag: Record<string, number>;
    byPriority: PriorityStats;
}
