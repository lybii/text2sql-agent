import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { MessageSquarePlus, Trash2 } from "lucide-react";
import { useNavigate } from "react-router";

import { api } from "../../api/client";
import { Spinner } from "../../components/ui";

export function ConversationSidebar({ activeId }: { activeId: number | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["conversations"], queryFn: api.conversations });
  const remove = useMutation({
    mutationFn: api.deleteConversation,
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
      if (id === activeId) navigate("/chat");
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-slate-200 px-3 pt-4">
      <button
        onClick={() => navigate("/chat")}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50"
      >
        <MessageSquarePlus className="size-4" /> Cuộc trò chuyện mới
      </button>
      <p className="px-3 pb-2 pt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">Gần đây</p>
      <div className="scroll-thin min-h-0 flex-1 space-y-0.5 overflow-y-auto pb-3">
        {isLoading && <div className="p-3"><Spinner /></div>}
        {data?.map((c) => (
          <div
            key={c.id}
            className={clsx(
              "group flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm",
              c.id === activeId ? "bg-brand-50 text-brand-700" : "text-slate-700 hover:bg-slate-100",
            )}
            onClick={() => navigate(`/chat/${c.id}`)}
          >
            <span className="flex-1 truncate">{c.title}</span>
            <button
              aria-label="Xóa cuộc trò chuyện"
              className="hidden text-slate-400 hover:text-rose-600 group-hover:block"
              onClick={(e) => {
                e.stopPropagation();
                remove.mutate(c.id);
              }}
            >
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
        {data?.length === 0 && <p className="px-3 py-2 text-xs text-slate-400">Chưa có cuộc trò chuyện nào.</p>}
      </div>
    </div>
  );
}
