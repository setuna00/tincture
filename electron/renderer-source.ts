export function rendererSource(packaged: boolean, bundledWww: string, env: NodeJS.ProcessEnv) {
  if (packaged) return { devUrl: undefined, www: bundledWww }
  return { devUrl: env.PE_DEV_URL, www: env.PE_WWW ?? bundledWww }
}
