export interface ResolvedProfile {
  roomId: string;
  regNo?: string;
  verified: boolean;
}

export interface HostelProfileProvider {
  name: 'MANUAL' | 'CSV' | 'VTOP';
  resolve(
    input: unknown,
    ctx: { userId: string; email?: string },
  ): Promise<ResolvedProfile>;
}
