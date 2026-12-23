import React, { useEffect, useState } from 'react';
import { CheckSquare, CalendarDays } from 'lucide-react';
import type { NhanVien } from '../../types';
import { TaskManagement } from './TaskManagement';
import { WeddingDispatch } from './WeddingDispatch';

interface Props {
  staffList: NhanVien[];
  currentUser: NhanVien;
  onRefresh: () => void;
  /** Công việc hoặc lịch cưới cần mở, khi người dùng bấm vào thông báo. */
  focus?: { id: string; at: number } | null;
}

const sectionOf = (id?: string): 'tasks' | 'weddings' => (id?.startsWith('QL-LICH_CUOI') ? 'weddings' : 'tasks');

export const WorkHub: React.FC<Props> = ({ staffList, currentUser, onRefresh, focus }) => {
  const [section, setSection] = useState<'tasks' | 'weddings'>(sectionOf(focus?.id));
  useEffect(() => { if (focus) setSection(sectionOf(focus.id)); }, [focus]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E7DFD5] bg-white p-2">
        <button
          type="button"
          onClick={() => setSection('tasks')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${section === 'tasks' ? 'bg-[#c5a059] text-stone-950' : 'text-stone-600 hover:bg-stone-100'}`}
        >
          <CheckSquare size={16} /> Công việc
        </button>
        <button
          type="button"
          onClick={() => setSection('weddings')}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${section === 'weddings' ? 'bg-[#c5a059] text-stone-950' : 'text-stone-600 hover:bg-stone-100'}`}
        >
          <CalendarDays size={16} /> Lịch cưới & Điều phối
        </button>
      </div>

      {section === 'tasks' ? (
        <TaskManagement key={focus?.at} focusId={focus?.id} staffList={staffList} currentUser={currentUser} onRefresh={onRefresh} />
      ) : (
        <WeddingDispatch key={focus?.at} focusId={focus?.id} staffList={staffList} currentUser={currentUser} />
      )}
    </div>
  );
};
