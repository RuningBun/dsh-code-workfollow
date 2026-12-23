/** List the models available to the workbench. */
export async function modelList(llm) {
  const providers = llm?.listProviders() ?? [];
  const results = await Promise.allSettled(providers.map(async provider =>
    (await llm.listModels(provider.id)).map(model => ({ id: provider.id + ':' + model.id, label: provider.name + ' / ' + model.name }))));
  return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
}
