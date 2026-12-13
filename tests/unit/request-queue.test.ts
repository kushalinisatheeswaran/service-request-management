import { describe, expect, it } from "vitest";
import {
  escapeLikeLiteral,
  listRequestsQuerySchema,
} from "@/server/services/request.service";
import { listUsersQuerySchema } from "@/server/services/user.service";

describe("Day 4 Stage 2 Queue & Users Domain/Validation (Unit)", () => {
  it("QU-UNIT-01: escapeLikeLiteral escapes %, _, and \\ literally", () => {
    expect(escapeLikeLiteral("normal query")).toBe("normal query");
    expect(escapeLikeLiteral("%")).toBe("\\%");
    expect(escapeLikeLiteral("_")).toBe("\\_");
    expect(escapeLikeLiteral("\\")).toBe("\\\\");
    expect(escapeLikeLiteral("100%_bay\\01")).toBe("100\\%\\_bay\\\\01");
  });

  it("QU-UNIT-02: listRequestsQuerySchema & listUsersQuerySchema validate strictly", () => {
    expect(listRequestsQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });

    expect(
      listRequestsQuerySchema.parse({
        q: "  chiller  ",
        priority: "URGENT",
        status: "ASSIGNED",
        overdue: "true",
        assignedStaffId: "11111111-1111-4111-8111-111111111111",
        page: "2",
        pageSize: "50",
      }),
    ).toEqual({
      q: "chiller",
      priority: "URGENT",
      status: "ASSIGNED",
      overdue: true,
      assignedStaffId: "11111111-1111-4111-8111-111111111111",
      page: 2,
      pageSize: 50,
    });

    expect(listRequestsQuerySchema.parse({ overdue: "false" }).overdue).toBe(
      false,
    );

    for (const invalid of [
      { unknownParam: "1" },
      { page: "0" },
      { page: "1.5" },
      { pageSize: "0" },
      { pageSize: "51" },
      { priority: "CRITICAL" },
      { status: "OPEN" },
      { overdue: "yes" },
      { overdue: "1" },
      { assignedStaffId: "not-a-uuid" },
      { q: "x".repeat(201) },
    ]) {
      expect(listRequestsQuerySchema.safeParse(invalid).success).toBe(false);
    }

    expect(listUsersQuerySchema.parse({ role: "TECHNICIAN" })).toEqual({
      role: "TECHNICIAN",
    });
    for (const invalidUserQuery of [
      {},
      { role: "" },
      { role: "COORDINATOR" },
      { role: "INTAKE" },
      { role: "TECHNICIAN", extra: "1" },
    ]) {
      expect(listUsersQuerySchema.safeParse(invalidUserQuery).success).toBe(
        false,
      );
    }
  });
});
