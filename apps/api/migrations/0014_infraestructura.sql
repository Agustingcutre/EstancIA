-- Aguadas, alambrados e instalaciones: dónde están y qué arreglo tienen agendado.
alter table app.machine
  drop constraint machine_kind_check,
  add constraint machine_kind_check check (kind in ('tractor','harvester','sprayer','seeder',
    'vehicle','implement','water','facility','fence')),
  add column paddock_id uuid,
  add column repair_task_id uuid,
  add foreign key (org_id, farm_id, paddock_id) references app.paddock (org_id, farm_id, id),
  add foreign key (repair_task_id) references app.task (id);
grant update (paddock_id, repair_task_id) on app.machine to estancia_app;
