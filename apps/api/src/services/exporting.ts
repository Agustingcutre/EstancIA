import { type OrgExport } from '@estancia/domain';
import { sql } from 'drizzle-orm';
import type { TenantContext } from '../db.ts';
import { wholeOrg } from './organization.ts';

/** Nombre en la carpeta y tabla. Todo lo de la organización está acá o en `NOT_EXPORTED`. */
export const EXPORTED: Record<string, string> = {
  company: 'empresas',
  farm: 'campos',
  paddock: 'potreros',
  warehouse: 'depositos',
  item: 'articulos',
  item_batch: 'articulos-lotes',
  stock_movement: 'inventario-movimientos',
  stock_balance: 'inventario-saldos',
  stock_minimum: 'inventario-minimos',
  stock_policy: 'inventario-reglas',
  stock_adjustment: 'inventario-ajustes',
  herd: 'rodeos',
  cattle_movement: 'hacienda-movimientos',
  cattle_balance: 'hacienda-saldos',
  animal: 'animales',
  weight_record: 'pesadas',
  health_protocol: 'sanidad-protocolos',
  health_event: 'sanidad-aplicaciones',
  repro_event: 'reproduccion',
  chute_session: 'manga',
  chute_entry: 'manga-animales',
  task: 'tareas',
  planning_settings: 'calendario-reglas',
  rain_record: 'lluvias',
  machine: 'maquinas',
  machine_reading: 'maquinas-lecturas',
  machine_plan: 'maquinas-mantenimiento-programado',
  machine_service: 'maquinas-mantenimiento-hecho',
  campaign: 'campanas',
  crop: 'cultivos',
  work_plan: 'labores-ordenes',
  work_plan_input: 'labores-ordenes-insumos',
  farm_work: 'labores',
  grain_test: 'granos-calidad',
  ration: 'raciones',
  ration_item: 'raciones-ingredientes',
  feeding: 'alimento-entregado',
  pen_lot: 'encierres',
  pasture_measure: 'pasto-mediciones',
  partner: 'proveedores-y-clientes',
  purchase_quote: 'cotizaciones',
  purchase_order: 'pedidos',
  purchase_order_line: 'pedidos-renglones',
  sale_reservation: 'ventas-reservas',
  sale_fixing: 'ventas-precio-fijado',
  haul: 'viajes',
  dispatch: 'viajes-cargas',
  haul_arrival: 'viajes-llegadas',
  bill: 'facturas',
  bill_line: 'facturas-renglones',
  bill_delivery: 'facturas-entregas',
  bill_haul: 'facturas-fletes',
  credit_note: 'notas-de-credito',
  credit_note_line: 'notas-de-credito-renglones',
  payment: 'pagos-y-cobros',
  cheque: 'cheques',
  cheque_move: 'cheques-movimientos',
  partner_credit: 'saldos-a-favor',
  withholding: 'retenciones',
  perception: 'percepciones',
  money_account: 'cuentas-de-dinero',
  fx_rate: 'cotizacion-dolar',
  reconciliation: 'conciliaciones',
  reconciliation_line: 'conciliaciones-renglones',
  period_close: 'meses-cerrados',
  chart_account: 'plan-de-cuentas',
  journal_line: 'libro-diario',
  cost_center: 'costos-centros',
  cost_unit: 'costos-unidades',
  cost_rule: 'costos-repartos',
  cost_correction: 'costos-correcciones',
  reference_price: 'precios-de-referencia',
  opportunity_cost: 'costos-de-oportunidad',
  asset: 'bienes',
  asset_retirement: 'bienes-bajas',
  budget_line: 'presupuesto',
  document: 'documentos',
  mission: 'vuelos',
  mission_video: 'vuelos-videos',
  mission_count: 'vuelos-conteos',
  mission_measure: 'vuelos-medidas',
  market_profile: 'mercado-perfil',
  market_truck: 'mercado-camiones',
  market_listing: 'mercado-publicaciones',
  event_reversal: 'anulaciones',
  domain_event: 'historia',
};
/** Lo técnico, lo secreto y lo que también es de otra organización. */
export const NOT_EXPORTED: Record<string, string> = {
  invitation: 'huellas de enlaces de acceso',
  membership: 'sale en personas, con su nombre',
  command: 'identificadores para no duplicar',
  outbox: 'cola interna',
  proposal: 'propuestas del asistente sin confirmar',
  task_alert: 'avisos ya enviados',
  alert_read: 'avisos leídos',
  file: 'ubicación interna de los archivos',
  mission_video_part: 'partes internas de un video',
  market_contact: 'código y teléfono del mercado, a la vista en pantalla',
  market_invite: 'también es de la otra parte',
  market_report: 'denuncias',
  subscription: 'a la vista en Plan',
};

/** Todos los datos de la organización, tal como están guardados. Nunca depende del plan. */
export async function exportAll(ctx: TenantContext): Promise<OrgExport> {
  ctx.require('org.manage');
  wholeOrg(ctx);
  const read = async (query: ReturnType<typeof sql>) =>
    (await ctx.tx.execute<{ row: Record<string, unknown> }>(query)).rows.map((r) => r.row);
  const tables: OrgExport['tables'] = [
    {
      name: 'personas',
      rows: await read(sql`
        select jsonb_build_object('user_id', u.id, 'nombre', u.name, 'correo', u.email,
                                  'rol', m.role, 'activo', m.active) as row
          from app.membership m join app.app_user u on u.id = m.user_id
         where m.org_id = ${ctx.orgId} order by u.name`),
    },
  ];
  for (const [table, name] of Object.entries(EXPORTED)) {
    const row =
      table === 'paddock'
        ? sql`to_jsonb(x) - 'org_id' || jsonb_build_object('boundary', st_asgeojson(x.boundary)::jsonb)`
        : sql`to_jsonb(x) - 'org_id'`;
    const rows = await read(
      sql`select ${row} as row from app.${sql.identifier(table)} x where x.org_id = ${ctx.orgId}`,
    );
    if (rows.length > 0) tables.push({ name, rows });
  }
  return { at: new Date().toISOString(), tables };
}
