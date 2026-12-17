import { useState } from "react";
import { get, query } from "../../api/client";
import { Page, Transaction } from "../../api/types";
import { PageHeading, Pager } from "../../components/Feedback";
import { TransactionTable } from "../../components/TransactionTable";
import { useLoad } from "../../components/useLoad";

export function StudentHistory() {
  const [page, setPage] = useState(1);
  const list = useLoad(() => get<Page<Transaction>>(`/student/transactions${query({ page })}`), String(page));

  return (
    <>
      <PageHeading eyebrow="LỊCH SỬ" title="Giao dịch của tôi" />
      <section className="panel">
        {list.error && <p className="feedback error">{list.error}</p>}
        {list.data && <TransactionTable items={list.data.items} showStudent={false} />}
        {list.data && <Pager page={list.data.page} total={list.data.total} pageSize={list.data.pageSize} onPage={setPage} />}
      </section>
    </>
  );
}
