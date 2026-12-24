import {
  addDays,
  addMoney,
  can,
  contractState,
  countGap,
  dryKilos,
  findByCode,
  isOpen,
  isPaid,
  mix,
  needsApproval,
  negate,
  pendingOf,
  times,
  type Category,
  type CommandBody,
  type Snapshot,
  type Stock,
  type Task,
  leftToDeliver,
  type Haul,
} from '@estancia/domain';

/**
 * Aplica sobre la copia local lo que todavía no confirmó el servidor. Es una vista previa:
 * no calcula lo que sigue (refuerzos, partos estimados), que lo decide el servidor al recibirlo.
 */
export function project(
  base: Snapshot,
  queue: readonly { commandId: string; command: CommandBody }[],
): Snapshot {
  const cattle = base.cattle.map((c) => ({ ...c }));
  const stock = base.stock.map((s) => ({ ...s }));
  let { tasks, animals, weights, chutes, rain, machines, works, workPlans, crops, missions } = base;
  let { grainTrips, grainTests, items } = base;
  let { paddocks, feedings, penLots, orders, finance, minimums, adjustments, reservations, hauls } =
    base;
  const cash = (id: string, amount: string) =>
    (finance?.accounts ?? []).map((a) =>
      a.id === id ? { ...a, balance: addMoney(a.balance, amount) } : a,
    );

  const heads = (herdId: string, paddockId: string, category: Category, n: number) => {
    const line = cattle.find(
      (c) => c.herdId === herdId && c.paddockId === paddockId && c.category === category,
    );
    const farmId = base.herds.find((h) => h.id === herdId)?.farmId;
    if (line) line.heads += n;
    else if (farmId) cattle.push({ farmId, herdId, paddockId, category, heads: n });
  };
  const headsAt = (paddockId: string) =>
    cattle.filter((c) => c.paddockId === paddockId).reduce((n, c) => n + c.heads, 0);
  const move = (key: Pick<Stock, 'warehouseId' | 'itemId' | 'batchId'>, n: number, on: string) => {
    const line = stock.find(
      (s) =>
        s.warehouseId === key.warehouseId && s.itemId === key.itemId && s.batchId === key.batchId,
    );
    if (line) line.quantity = String(Number(line.quantity) + n);
    else stock.push({ ...key, quantity: String(n), lastMovementOn: on });
  };
  const patch = (id: string | undefined, change: Partial<Task>) => {
    if (id) tasks = tasks.map((t) => (t.id === id ? { ...t, ...change } : t));
  };

  /** Una salida que cumple una reserva o va en un viaje: las dos pantallas la ven al instante. */
  const dispatch = (
    p: { occurredOn: string; reservationId?: string | undefined; haulId?: string | undefined },
    load: Pick<Haul['loads'][number], 'eventId' | 'kind' | 'herdId' | 'category' | 'itemId'>,
    n: number,
  ) => {
    const haul = hauls.find((h) => h.id === p.haulId);
    const id = p.reservationId ?? haul?.reservationId;
    const done = { status: 'done' as const, completedOn: p.occurredOn };
    if (haul) {
      patch(haul.taskId ?? undefined, done);
      const loads = [...haul.loads, { ...load, occurredOn: p.occurredOn, quantity: String(n) }];
      hauls = hauls.map((h) => (h === haul ? { ...h, status: 'loaded', loads } : h));
    }
    reservations = reservations.map((r) => {
      if (r.id !== id) return r;
      const next = { ...r, delivered: String(Number(r.delivered) + n) };
      if (leftToDeliver(next) > 0) return next;
      patch(r.taskId ?? undefined, done);
      return { ...next, status: 'done' };
    });
  };

  for (const { commandId, command } of queue) {
    const before = new Map(paddocks.map((p) => [p.id, headsAt(p.id)]));
    switch (command.type) {
      case 'forage.receive':
      case 'forage.consume':
      case 'supply.receive':
      case 'supply.consume': {
        const p = command.payload;
        const n = Number(p.quantity) * (command.type.endsWith('.receive') ? 1 : -1);
        move({ ...p, batchId: null }, n, p.occurredOn);
        break;
      }
      case 'stock.transfer': {
        const p = command.payload;
        const key = { itemId: p.itemId, batchId: p.batchId ?? null };
        move({ ...key, warehouseId: p.fromWarehouseId }, -Number(p.quantity), p.occurredOn);
        move({ ...key, warehouseId: p.toWarehouseId }, Number(p.quantity), p.occurredOn);
        break;
      }
      case 'stock.return': {
        const p = command.payload;
        move({ ...p, batchId: p.batchId ?? null }, -Number(p.quantity), p.occurredOn);
        break;
      }
      case 'stock.approve': {
        const p = command.payload;
        const a = adjustments.find((x) => x.id === p.adjustmentId);
        if (a && p.approve) move(a, countGap(a.counted, a.expected), a.occurredOn);
        adjustments = adjustments.filter((x) => x.id !== p.adjustmentId);
        break;
      }
      case 'stock.count': {
        const p = command.payload;
        // Si lo tiene que aprobar otra persona, el saldo no cambia todavía.
        if (
          !can(base.role, 'stock.correct') ||
          needsApproval(p.counted, p.expected, base.approvalPct)
        )
          break;
        move({ ...p, batchId: p.batchId ?? null }, countGap(p.counted, p.expected), p.occurredOn);
        break;
      }
      case 'stock.minimum': {
        const p = command.payload;
        minimums = [
          ...minimums.filter((m) => m.farmId !== p.farmId || m.itemId !== p.itemId),
          ...(Number(p.quantity) > 0 ? [p] : []),
        ];
        break;
      }
      case 'cattle.enter':
      case 'cattle.exit': {
        const p = command.payload;
        heads(
          p.herdId,
          p.paddockId,
          p.category,
          command.type === 'cattle.enter' ? p.heads : -p.heads,
        );
        if (command.type === 'cattle.exit')
          dispatch(
            command.payload,
            {
              eventId: commandId,
              kind: 'cattle',
              herdId: p.herdId,
              category: p.category,
              itemId: null,
            },
            p.heads,
          );
        if (command.type === 'cattle.exit')
          animals = animals.filter((a) => a.id !== command.payload.animalId);
        break;
      }
      case 'cattle.transfer': {
        const p = command.payload;
        heads(p.herdId, p.fromPaddockId, p.category, -p.heads);
        heads(p.herdId, p.toPaddockId, p.category, p.heads);
        break;
      }
      case 'cattle.recategorize': {
        const p = command.payload;
        heads(p.herdId, p.paddockId, p.from, -p.heads);
        heads(p.herdId, p.paddockId, p.to, p.heads);
        break;
      }
      case 'repro.calving': {
        const p = command.payload;
        if (p.males > 0) heads(p.herdId, p.paddockId, 'ternero', p.males);
        if (p.females > 0) heads(p.herdId, p.paddockId, 'ternera', p.females);
        break;
      }
      case 'repro.weaning': {
        const p = command.payload;
        for (const [category, n] of [
          ['ternero', p.males],
          ['ternera', p.females],
        ] as const) {
          if (n === 0) continue;
          heads(p.herdId, p.paddockId, category, -n);
          heads(p.toHerdId, p.toPaddockId, category, n);
        }
        break;
      }
      case 'health.apply': {
        const p = command.payload;
        const itemId = base.batches.find((b) => b.id === p.batchId)?.itemId;
        if (itemId) move({ ...p, itemId }, -Number(p.quantity), p.occurredOn);
        const total = cattle
          .filter((c) => c.herdId === p.herdId && c.category === p.category)
          .reduce((n, c) => n + c.heads, 0);
        if (p.heads >= total) patch(p.taskId, { status: 'done', completedOn: p.occurredOn });
        break;
      }
      case 'weight.record': {
        const p = command.payload;
        const animal = base.animals.find((a) => a.id === p.animalId);
        const herdId = animal?.herdId ?? p.herdId;
        const category = animal?.category ?? p.category;
        const farmId = base.herds.find((h) => h.id === herdId)?.farmId;
        if (herdId && category && farmId)
          weights = [
            {
              id: commandId,
              farmId,
              animalId: animal?.id ?? null,
              herdId,
              category,
              heads: p.heads ?? 1,
              kilos: p.kilos,
              occurredOn: p.occurredOn,
            },
            ...weights,
          ];
        break;
      }
      case 'mission.create': {
        const { missionId: id, taskId, ...p } = command.payload;
        patch(taskId, { status: 'done', completedOn: p.flownOn });
        missions = [
          {
            ...{ id, eventId: commandId, farmId: p.farmId, purpose: p.purpose, flownOn: p.flownOn },
            ...{ paddockId: p.paddockId ?? null, herdId: p.herdId ?? null, note: p.note ?? null },
            // El stock de ese día lo calcula el servidor con todos los movimientos.
            ...{ by: '', stock: null, videos: [], counts: [] },
          },
          ...missions,
        ];
        break;
      }
      case 'mission.count': {
        const p = command.payload;
        missions = missions.map((m) =>
          m.id === p.missionId
            ? {
                ...m,
                counts: [
                  {
                    ...{ id: commandId, eventId: commandId, heads: p.heads, by: '' },
                    ...{ videoId: p.videoId ?? null, marked: !!p.marks, note: p.note ?? null },
                  },
                  ...m.counts,
                ],
              }
            : m,
        );
        break;
      }
      case 'chute.open': {
        const { sessionId, ...p } = command.payload;
        chutes = [
          {
            id: sessionId,
            farmId: p.farmId,
            purpose: p.purpose,
            occurredOn: p.occurredOn,
            herdId: p.herdId ?? null,
            paddockId: p.paddockId ?? null,
            taskId: p.taskId ?? null,
            status: 'open',
            openedBy: '',
            entries: [],
          },
          ...chutes,
        ];
        break;
      }
      case 'chute.close':
        chutes = chutes.map((c) =>
          c.id === command.payload.sessionId
            ? { ...c, status: command.payload.reopen ? 'open' : 'closed' }
            : c,
        );
        break;
      case 'chute.record': {
        const p = command.payload;
        const chute = chutes.find((c) => c.id === p.sessionId);
        if (!chute) break;
        const animal = findByCode(animals, chute.farmId, p.code);
        chutes = chutes.map((c) =>
          c === chute
            ? {
                ...c,
                entries: [
                  {
                    id: commandId,
                    eventId: commandId,
                    animalId: animal?.id ?? null,
                    code: p.code.toUpperCase(),
                    kilos: p.kilos ?? null,
                    finding: p.finding ?? null,
                    note: p.note ?? null,
                    toHerdId: p.toHerdId ?? null,
                  },
                  ...c.entries,
                ],
              }
            : c,
        );
        if (animal && p.kilos)
          weights = [
            {
              id: commandId,
              farmId: chute.farmId,
              animalId: animal.id,
              herdId: animal.herdId,
              category: animal.category,
              heads: 1,
              kilos: p.kilos,
              occurredOn: chute.occurredOn,
            },
            ...weights,
          ];
        if (animal && p.toHerdId) {
          const { toHerdId } = p;
          const from = cattle.filter(
            (c) => c.herdId === animal.herdId && c.category === animal.category && c.heads > 0,
          );
          const place =
            from.find((c) => c.paddockId === chute.paddockId) ??
            (from.length === 1 ? from[0] : undefined);
          if (place) {
            heads(animal.herdId, place.paddockId, animal.category, -1);
            heads(toHerdId, place.paddockId, animal.category, 1);
          }
          animals = animals.map((a) => (a.id === animal.id ? { ...a, herdId: toHerdId } : a));
        }
        break;
      }
      case 'weight.correct':
        weights = weights.map((w) =>
          w.id === command.payload.weightId ? { ...w, kilos: command.payload.kilos } : w,
        );
        break;
      case 'task.complete': {
        const p = command.payload;
        patch(p.taskId, { status: 'done', completedOn: p.occurredOn });
        break;
      }
      case 'task.update': {
        const p = command.payload;
        const old = tasks.find((t) => t.id === p.taskId);
        if (!old) break;
        const span = old.dueEndOn
          ? (Date.parse(old.dueEndOn) - Date.parse(old.dueOn)) / 864e5
          : null;
        patch(p.taskId, {
          ...(p.dueOn
            ? { dueOn: p.dueOn, dueEndOn: span === null ? null : addDays(p.dueOn, span) }
            : {}),
          ...(p.assigneeId !== undefined ? { assigneeId: p.assigneeId } : {}),
          ...(p.remindDays ? { remindDays: p.remindDays } : {}),
          ...(p.repeat !== undefined
            ? {
                repeatDays: p.repeat && 'days' in p.repeat ? p.repeat.days : null,
                repeatMonths: p.repeat && 'months' in p.repeat ? p.repeat.months : null,
                repeatDay:
                  p.repeat && 'months' in p.repeat
                    ? (old.repeatDay ?? Number((p.dueOn ?? old.dueOn).slice(8)))
                    : null,
              }
            : {}),
          ...(p.status ? { status: p.status, statusReason: p.reason ?? null } : {}),
        });
        break;
      }
      case 'task.create': {
        const p = command.payload;
        tasks = [
          ...tasks,
          {
            id: commandId,
            farmId: p.farmId,
            kind: p.kind,
            title: p.title,
            dueOn: p.dueOn,
            dueEndOn: null,
            status: 'open',
            assigneeId: p.assigneeId ?? null,
            herdId: p.herdId ?? null,
            paddockId: p.paddockId ?? null,
            category: null,
            protocolId: null,
            planId: null,
            billId: null,
            chequeId: null,
            source: 'manual',
            estimated: false,
            remindDays: p.remindDays ?? base.planning.remindDays,
            repeatDays: p.repeatDays ?? null,
            repeatMonths: p.repeatMonths ?? null,
            repeatDay: p.repeatMonths ? Number(p.dueOn.slice(8)) : null,
            statusReason: null,
            completedOn: null,
          },
        ];
        break;
      }
      case 'rain.record': {
        const p = command.payload;
        rain = [
          {
            id: commandId,
            eventId: commandId,
            farmId: p.farmId,
            paddockId: p.paddockId ?? null,
            occurredOn: p.occurredOn,
            mm: p.mm,
            source: 'manual',
            note: p.note ?? null,
          },
          ...rain,
        ];
        break;
      }
      case 'machine.swap': {
        const p = command.payload;
        const step = Number(p.lastValue) - Number(p.value);
        machines = machines.map((m) =>
          m.id === p.machineId
            ? {
                ...m,
                reading: { value: p.value, occurredOn: p.occurredOn },
                plans: m.plans.map((x) => ({
                  ...x,
                  dueValue: x.dueValue && String(Number(x.dueValue) - step),
                })),
              }
            : m,
        );
        break;
      }
      case 'item.add': {
        const fresh = command.payload.items.flatMap((i) => (i.id ? [{ ...i, id: i.id }] : []));
        items = [...items, ...fresh.filter((i) => !items.some((x) => x.id === i.id))];
        break;
      }
      case 'machine.place': {
        const { machineId, paddockId } = command.payload;
        machines = machines.map((m) => (m.id === machineId ? { ...m, paddockId } : m));
        break;
      }
      case 'machine.meter':
      case 'machine.status':
      case 'machine.service': {
        const c = command;
        const fixed =
          c.type === 'machine.status'
            ? c.payload.status === 'active'
            : c.type === 'machine.service' && c.payload.works;
        const repair = machines.find((m) => m.id === c.payload.machineId)?.repairTaskId;
        if (fixed && repair) patch(repair, { status: 'done' });
        machines = machines.map((m) => {
          if (m.id !== c.payload.machineId) return m;
          if (c.type === 'machine.status')
            return {
              ...m,
              status: c.payload.status,
              statusReason: c.payload.status === 'active' ? null : c.payload.reason,
            };
          const { value, occurredOn } = c.payload;
          const newer = value && (!m.reading || occurredOn >= m.reading.occurredOn);
          return {
            ...m,
            ...(newer ? { reading: { value, occurredOn } } : {}),
            ...(c.type === 'machine.service' && c.payload.works
              ? { status: 'active' as const, statusReason: null }
              : {}),
          };
        });
        if (c.type === 'machine.service' && c.payload.planId) {
          const { planId, occurredOn } = c.payload;
          patch(tasks.find((t) => t.planId === planId && isOpen(t))?.id, {
            status: 'done',
            completedOn: occurredOn,
          });
        }
        break;
      }
      case 'work.record': {
        const p = command.payload;
        const lot = crops.find((c) => c.id === p.cropId);
        if (!lot) break;
        for (const x of p.inputs) move({ ...x, batchId: null }, -Number(x.quantity), p.occurredOn);
        // El grano de un cultivo nuevo lo crea el servidor: hasta entonces no hay dónde mostrarlo.
        const grain = base.items.find((i) => i.kind === 'grain' && i.crop === lot.crop);
        for (const x of (grain && p.stored) || [])
          move(
            { warehouseId: x.warehouseId, itemId: grain!.id, batchId: null },
            Number(x.kilos),
            p.occurredOn,
          );
        const plan = workPlans.find((w) => w.id === p.planId);
        works = [
          {
            id: commandId,
            eventId: commandId,
            farmId: lot.farmId,
            cropId: lot.id,
            kind: p.kind,
            occurredOn: p.occurredOn,
            areaHa: p.areaHa,
            machineId: p.machineId ?? null,
            contractor: p.contractor ?? null,
            yieldKg: p.yieldKg ?? null,
            cost: p.cost ?? null,
            currency: p.currency ?? null,
            note: p.note ?? null,
            inputs: p.inputs.map(({ itemId, quantity }) => ({ itemId, quantity })),
            order: plan
              ? {
                  number: plan.number,
                  areaHa: plan.areaHa,
                  inputs: plan.inputs.map((x) => ({
                    itemId: x.itemId,
                    quantity: times(x.perHa, plan.areaHa),
                  })),
                }
              : null,
          },
          ...works,
        ];
        const plus = (a: string, b: string) => String(Math.round((+a + +b) * 100) / 100);
        crops = crops.map((c) =>
          c !== lot
            ? c
            : p.kind === 'sowing'
              ? { ...c, sownHa: plus(c.sownHa, p.areaHa), sownOn: c.sownOn ?? p.occurredOn }
              : p.kind === 'harvest'
                ? {
                    ...c,
                    harvestedHa: plus(c.harvestedHa, p.areaHa),
                    yieldKg: plus(c.yieldKg, p.yieldKg ?? '0'),
                  }
                : c,
        );
        if (plan) {
          patch(plan.taskId, { status: 'done', completedOn: p.occurredOn });
          workPlans = workPlans.filter((w) => w !== plan);
        }
        break;
      }
      case 'grain.deliver': {
        const p = command.payload;
        move({ ...p, batchId: null }, -Number(p.quantity), p.occurredOn);
        dispatch(
          p,
          { eventId: commandId, kind: 'grain', herdId: null, category: null, itemId: p.itemId },
          Number(p.quantity),
        );
        const farmId = base.warehouses.find((x) => x.id === p.warehouseId)?.farmId;
        const reservationId =
          p.reservationId ?? hauls.find((h) => h.id === p.haulId)?.reservationId ?? null;
        if (farmId)
          grainTrips = [
            {
              eventId: commandId,
              farmId,
              warehouseId: p.warehouseId,
              itemId: p.itemId,
              occurredOn: p.occurredOn,
              kilos: p.quantity,
              partnerId:
                p.partnerId ?? reservations.find((r) => r.id === reservationId)?.partnerId ?? null,
              waybill: p.waybill ?? null,
              reservationId,
            },
            ...grainTrips,
          ];
        break;
      }
      case 'grain.test': {
        const { farmId, deliveryId, ...p } = command.payload;
        const trip = grainTrips.find((x) => x.eventId === deliveryId);
        const place = trip ?? p;
        if (!place.warehouseId || !place.itemId) break;
        grainTests = [
          {
            id: commandId,
            eventId: commandId,
            farmId,
            deliveryId: deliveryId ?? null,
            warehouseId: place.warehouseId,
            itemId: place.itemId,
            testedOn: p.testedOn,
            certificate: p.certificate ?? null,
            moisture: p.moisture ?? null,
            foreignMatter: p.foreignMatter ?? null,
            damaged: p.damaged ?? null,
            protein: p.protein ?? null,
            testWeight: p.testWeight ?? null,
            kilosOff: p.kilosOff ?? null,
            priceChange: p.priceChange ?? null,
            note: p.note ?? null,
          },
          ...grainTests,
        ];
        break;
      }
      case 'sale.fix': {
        const { reservationId, occurredOn, kilos, unitPrice, currency } = command.payload;
        reservations = reservations.map((r) => {
          if (r.id !== reservationId) return r;
          const fixings = [{ eventId: commandId, occurredOn, kilos, unitPrice }, ...r.fixings];
          const next = { ...r, fixings, currency: r.currency ?? currency };
          if (contractState(next).toFix === 0)
            patch(r.fixTaskId ?? undefined, { status: 'done', completedOn: occurredOn });
          return next;
        });
        break;
      }
      case 'sale.close': {
        const { reservationId, reason } = command.payload;
        reservations = reservations.map((r) =>
          r.id === reservationId ? { ...r, status: 'closed', closedReason: reason } : r,
        );
        break;
      }
      case 'haul.cancel': {
        const { haulId } = command.payload;
        hauls = hauls.map((h) => (h.id === haulId ? { ...h, status: 'cancelled' } : h));
        break;
      }
      case 'haul.arrive': {
        const p = command.payload;
        hauls = hauls.map((h) =>
          h.id === p.haulId
            ? {
                ...h,
                status: 'arrived',
                arrival: {
                  eventId: commandId,
                  arrivedOn: p.arrivedOn,
                  heads: p.heads ?? null,
                  originKg: p.originKg ?? null,
                  arrivedKg: p.arrivedKg ?? null,
                  note: p.note ?? null,
                },
              }
            : h,
        );
        break;
      }
      case 'grain.feed': {
        const p = command.payload;
        move({ ...p, batchId: null }, -Number(p.quantity), p.occurredOn);
        move({ ...p, itemId: p.toItemId, batchId: null }, Number(p.quantity), p.occurredOn);
        break;
      }
      case 'paddock.configure': {
        const { paddockId, use, grazeDays, restDays } = command.payload;
        paddocks = paddocks.map((p) =>
          p.id === paddockId ? { ...p, use, grazeDays, restDays } : p,
        );
        break;
      }
      case 'feed.record': {
        const p = command.payload;
        const farmId = paddocks.find((x) => x.id === p.paddockId)?.farmId;
        const ration = base.rations.find((r) => r.id === p.rationId);
        if (!farmId) break;
        const parts = ration
          ? mix(ration, p.quantity)
          : p.itemId
            ? [{ itemId: p.itemId, quantity: p.quantity, dryMatter: null }]
            : [];
        for (const x of parts)
          move(
            { warehouseId: p.warehouseId, itemId: x.itemId, batchId: null },
            -Number(x.quantity),
            p.occurredOn,
          );
        const weighed = ration || base.items.find((i) => i.id === p.itemId)?.unit === 'kg';
        feedings = [
          {
            id: commandId,
            eventId: commandId,
            farmId,
            paddockId: p.paddockId,
            occurredOn: p.occurredOn,
            rationId: p.rationId ?? null,
            itemId: p.itemId ?? null,
            quantity: p.quantity,
            kilos: weighed ? p.quantity : null,
            dryKilos: ration ? dryKilos(parts) : null,
            heads: headsAt(p.paddockId),
          },
          ...feedings,
        ];
        break;
      }
      case 'purchase.receive': {
        const p = command.payload;
        const itemId = orders.flatMap((o) => o.lines).find((l) => l.id === p.orderLineId)?.itemId;
        // Un lote nuevo recién existe cuando lo confirma el servidor.
        if (itemId && !p.batch)
          move(
            { warehouseId: p.warehouseId, itemId, batchId: null },
            Number(p.quantity),
            p.occurredOn,
          );
        orders = orders.map((o) => {
          if (!o.lines.some((l) => l.id === p.orderLineId)) return o;
          const lines = o.lines.map((l) =>
            l.id === p.orderLineId
              ? { ...l, received: String(Number(l.received) + Number(p.quantity)) }
              : l,
          );
          const done = lines.every((l) => pendingOf(l) === '0');
          return { ...o, lines, status: done ? 'received' : o.status };
        });
        break;
      }
      case 'payment.record': {
        const { billId, accountId, cheque, chequeId, creditId, amount, withholdings, occurredOn } =
          command.payload;
        const bill = finance?.bills.find((b) => b.id === billId);
        if (!finance || !bill) break;
        const paid = addMoney(bill.paid, amount, ...(withholdings ?? []).map((w) => w.amount));
        finance = {
          ...finance,
          bills: finance.bills.map((b) => (b.id === billId ? { ...b, paid } : b)),
          // Con un cheque propio el banco se mueve recién cuando se debita.
          accounts:
            accountId && !cheque
              ? cash(accountId, bill.direction === 'sale' ? amount : negate(amount))
              : finance.accounts,
          credits: finance.credits.map((c) =>
            c.id === creditId ? { ...c, left: addMoney(c.left, negate(amount)) } : c,
          ),
          cheques: finance.cheques.map((c) =>
            c.id === chequeId
              ? { ...c, state: 'endorsed', endorsedTo: bill.partnerId, since: occurredOn }
              : c,
          ),
        };
        if (isPaid({ total: bill.total, paid }))
          patch(tasks.find((t) => t.billId === billId && isOpen(t))?.id, {
            status: 'done',
            completedOn: occurredOn,
          });
        break;
      }
      case 'expense.record':
        if (finance)
          finance = {
            ...finance,
            accounts: cash(command.payload.accountId, negate(command.payload.amount)),
          };
        break;
      case 'pen.close': {
        const { lotId, endedOn, exitKg } = command.payload;
        penLots = penLots.map((l) =>
          l.id === lotId ? { ...l, status: 'closed', endedOn, exitKg } : l,
        );
        break;
      }
      default:
        // Lo demás se ve en Pendientes y aparece acá cuando el servidor lo confirma.
        break;
    }
    // Un potrero que se llena o se vacía empieza a contar desde ese día.
    const on =
      command.type.startsWith('cattle') && 'occurredOn' in command.payload
        ? command.payload.occurredOn
        : null;
    if (on)
      paddocks = paddocks.map((p) => {
        const [was, now] = [before.get(p.id)!, headsAt(p.id)];
        if (was <= 0 && now > 0) return { ...p, occupiedSince: on, emptySince: null };
        if (was > 0 && now <= 0) {
          patch(
            tasks.find((t) => t.source === 'grazing' && t.paddockId === p.id && isOpen(t))?.id,
            { status: 'done', completedOn: on },
          );
          return { ...p, occupiedSince: null, emptySince: on };
        }
        return p;
      });
  }
  return {
    ...base,
    items,
    paddocks,
    feedings,
    penLots,
    orders,
    reservations,
    grainTrips,
    grainTests,
    hauls,
    finance,
    cattle: cattle.filter((c) => c.heads !== 0),
    stock,
    minimums,
    adjustments,
    tasks,
    animals,
    weights,
    chutes,
    missions,
    rain,
    machines,
    works,
    workPlans,
    crops,
  };
}
