import { useState } from "react";
import { get, query } from "../../api/client";
import { Device, Page, Transaction } from "../../api/types";
import { PageHeading, Pager } from "../../components/Feedback";
import { TransactionTable } from "../../components/TransactionTable";
import { useLoad } from "../../components/useLoad";
import { STUDENT_CODE } from "../../validation";

export function AdminTransactions() {
  const [student, setStudent] = useState("");
  const [device, setDevice] = useState("");
  const [page, setPage] = useState(1);
  // Filter by student only once the code is complete, so typing does not hit the API with half a code.
  const studentFilter = STUDENT_CODE.test(student) ? student : "";
  const devices = useLoad(() => get<Device[]>("/admin/devices"));
  const list = useLoad(() => get<Page<Transaction>>(`/admin/transactions${query({ student: studentFilter, device, page })}`),
    `${studentFilter}|${device}|${page}`);

  return (
    <>
      <PageHeading eyebrow="QUẢN TRỊ" title="Giao dịch" />
      <section className="panel">
        <div className="data-toolbar">
          <label>Mã sinh viên
            <input value={student} placeholder="CT050123" onChange={(e) => { setStudent(e.target.value.toUpperCase().trim()); setPage(1); }} />
          </label>
          <label>Thiết bị
            <select value={device} onChange={(e) => { setDevice(e.target.value); setPage(1); }}>
              <option value="">Tất cả</option>
              {devices.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        </div>
        {list.error && <p className="feedback error">{list.error}</p>}
        {list.data && <TransactionTable items={list.data.items} showStudent />}
        {list.data && <Pager page={list.data.page} total={list.data.total} pageSize={list.data.pageSize} onPage={setPage} />}
      </section>
    </>
  );
}
