import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { Registro } from '@/components/Cadastro';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { INPUT_CLASS, LABEL_CLASS } from '@/components/FormCrm';
import { NumberField } from '@/components/NumberField';
import { api, dataBr, qtd } from '@/lib/api';
import { nomeSituacao } from '@/lib/ops';

/** Liga o item de pedido a uma OP aberta do mesmo produto e variante; a reserva vem nas entradas dela */
export function Ligar({ item, onFechar, onLigada }: { item: Registro; onFechar: () => void; onLigada: (numero: number, reservado: number) => void }) {
  const [ops, setOps] = useState<Registro[] | null>(null);
  const [op, setOp] = useState('');
  const [quantidade, setQuantidade] = useState<string | number>('');
  const [erro, setErro] = useState('');
  useEffect(() => void api(`/api/pedidos/${item.id}/ops`).then((l: Registro[]) => {
    setOps(l);
    const primeira = l.find((o) => o.disponivel > 0);
    if (primeira) (setOp(String(primeira.id)), setQuantidade(Math.min(item.falta, primeira.disponivel)));
  }, (e) => setErro(e.message)), [item]);
  const escolhida = ops?.find((o) => String(o.id) === op);

  return (
    <ConfirmDialog titulo="Ligar a uma OP" tom="normal" confirmar="Ligar" onCancelar={onFechar}
      mensagem={`Pedido ${item.pedido} — ${item.sku} ${item.produto}${item.variante ? ` — ${item.variante}` : ''}: faltam ${qtd(item.falta)} ${item.unidade}. O que a OP já produziu e está livre no estoque fica reservado agora; o resto, nas próximas entradas.`}
      onConfirmar={async () => {
        if (!escolhida) throw new Error('Escolha a OP.');
        const { numero, reservado } = await api(`/api/pedidos/${item.id}/ligar`, 'POST', { op: escolhida.id, quantidade, falta: item.falta });
        onLigada(numero, reservado);
      }}>
      {erro ? <p className="text-xs text-rose-600">{erro}</p> : !ops ? <Loader2 className="w-4 h-4 animate-spin" /> : !ops.length ? (
        <p className="text-xs text-stone-500">Nenhuma OP aberta deste produto e variante.</p>
      ) : (
        <div className="space-y-3">
          <div>
            <label className={LABEL_CLASS}>OP</label>
            <select aria-label="OP" value={op} onChange={(e) => {
              setOp(e.target.value);
              const o = ops.find((x) => String(x.id) === e.target.value);
              if (o) setQuantidade(Math.min(item.falta, o.disponivel));
            }} className={`${INPUT_CLASS} mt-1`}>
              {ops.map((o) => (
                <option key={o.id} value={o.id} disabled={!(o.disponivel > 0)}>
                  OP {o.numero} • {nomeSituacao(o.status)}{o.entrega_prevista ? ` • ${dataBr(o.entrega_prevista)}` : ''} • livre {qtd(o.disponivel)} de {qtd(o.restante)}
                </option>
              ))}
            </select>
            {escolhida?.pedidos && <p className="mt-1 text-[11px] text-stone-500">Já atende os pedidos {escolhida.pedidos}. Livre = o que falta produzir menos o que já é de outros pedidos.</p>}
          </div>
          <div>
            <label className={LABEL_CLASS}>Quantidade</label>
            <NumberField required scale={4} value={quantidade} onChange={setQuantidade} className={`${INPUT_CLASS} mt-1`} />
          </div>
        </div>
      )}
    </ConfirmDialog>
  );
}
