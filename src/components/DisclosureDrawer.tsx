import React, { useEffect, useRef } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { DisclosureSource } from '../types/financial';

interface DisclosureDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  metricName: string;
  periodLabel: string;
  formattedValue: string;
  disclosure: DisclosureSource | null;
}

export const DisclosureDrawer: React.FC<DisclosureDrawerProps> = ({
  isOpen, onClose, metricName, periodLabel, formattedValue, disclosure,
}) => {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = dialog.current;
    if (isOpen && disclosure && modal && !modal.open) modal.showModal();
    if ((!isOpen || !disclosure) && modal?.open) modal.close();
  }, [isOpen, disclosure]);

  const kind = disclosure?.evidenceKind;
  const status = kind === 'assumption' ? '用户假设' : kind === 'derived' ? '派生计算'
    : disclosure?.verified ? '原始披露' : '待核验';
  const canOpenSource = disclosure?.secOrCninfoUrl && kind !== 'assumption';

  return <dialog ref={dialog} onClose={onClose} aria-labelledby="disclosure-field-title"
    className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-dvh w-full max-w-lg overflow-y-auto border-l border-slate-700 bg-slate-900 p-6 text-slate-100 backdrop:bg-slate-950/75">
    {disclosure && <>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm text-slate-400">{periodLabel} · {status}</p>
          <h2 id="disclosure-field-title" className="mt-1 text-xl font-semibold">{metricName}</h2>
        </div>
        <button type="button" aria-label="关闭字段来源" autoFocus onClick={() => dialog.current?.close()} className="rounded-md p-2 hover:bg-slate-800">
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <p className="mt-5 text-2xl font-semibold tabular-nums">{formattedValue}</p>
      <dl className="mt-5 space-y-3 text-sm">
        {kind !== 'assumption' && <>
          <div><dt className="text-slate-400">报告及披露日期</dt><dd>{disclosure.filingType} · {disclosure.filingDate}</dd></div>
          <div><dt className="text-slate-400">来源编号</dt><dd className="break-all">{disclosure.accessionNumber}</dd></div>
          <div><dt className="text-slate-400">报表位置及字段</dt><dd>{disclosure.section}<br />{disclosure.lineItem}</dd></div>
        </>}
        <div><dt className="text-slate-400">{kind === 'derived' ? '计算公式' : '记录说明'}</dt><dd>{disclosure.quote}</dd></div>
      </dl>
      {canOpenSource && <a className="mt-6 inline-flex items-center gap-1 text-sm text-cyan-200 hover:underline"
        href={disclosure.secOrCninfoUrl} target="_blank" rel="noreferrer">打开披露来源<ArrowUpRight className="h-4 w-4" aria-hidden="true" /></a>}
    </>}
  </dialog>;
};
