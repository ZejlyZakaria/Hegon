import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listCompleteFinanceHistory } from "./service";
const row = (n: number) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12,"0")}`,
  operation_id: null, account_id: "00000000-0000-4000-8000-000000000001",
  kind: "opening", amount_minor: "1", effective_on: "2026-07-01", memo: "",
  created_at: "2027-01-01T00:00:00Z", reverses_operation_id: null, corrects_operation_id: null,
});
describe("Complete finance history pagination", () => {
  it("includes every page and sends the exact deterministic cursor", async () => {
    const first = Array.from({length:50},(_,i)=>row(i+1));
    const rpc=vi.fn().mockResolvedValueOnce({data:first,error:null}).mockResolvedValueOnce({data:[row(51)],error:null});
    const result=await listCompleteFinanceHistory({rpc} as unknown as SupabaseClient,"org");
    expect(result).toHaveLength(51);
    expect(rpc.mock.calls[1][1]).toMatchObject({p_before_id:first[49].id,p_before_created_at:first[49].created_at});
  });
  it("rejects a failed later page rather than returning a partial total", async () => {
    const rpc=vi.fn().mockResolvedValueOnce({data:Array.from({length:50},(_,i)=>row(i+1)),error:null})
      .mockResolvedValueOnce({data:null,error:new Error("offline")});
    await expect(listCompleteFinanceHistory({rpc} as unknown as SupabaseClient,"org")).rejects.toThrow("offline");
  });
  it("refuses a cursor that does not advance", async () => {
    const rpc=vi.fn().mockResolvedValue({data:Array.from({length:50},(_,i)=>row(i+1)),error:null});
    await expect(listCompleteFinanceHistory({rpc} as unknown as SupabaseClient,"org")).rejects.toThrow("did not advance");
  });
});
