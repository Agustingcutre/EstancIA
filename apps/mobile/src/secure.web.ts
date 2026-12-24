/** Solo para la vista previa en navegador, que no tiene llavero. No es un destino de producción. */
export const secure = {
  get: async (key: string) => localStorage.getItem(key),
  set: async (key: string, value: string) => localStorage.setItem(key, value),
  remove: async (key: string) => localStorage.removeItem(key),
};
