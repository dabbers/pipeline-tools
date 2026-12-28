// A component carries its editor schema and executor together.
export function tool(id, description, run, params = [], input = 'text', outputType = input, multiInput = false) {
  const [category, name] = id.split('/');
  return { category, name, description, params, inputTypes: [input].flat(), outputType, multiInput, run };
}

export const number = (name, value, min, max) =>
  ({ name, type: 'number', default: value, required: value === undefined, min, max, description: name });
export const choice = (name, ...options) =>
  ({ name, type: 'select', default: options[0], options, description: name });
export const string = name => ({ name, type: 'string', required: true, description: name });

export function register(catalog, executors, components) {
  for (const { run, ...definition } of components) {
    const { category, name } = definition;
    (catalog[category] ??= []).push(definition);
    (executors[category] ??= {})[name] = run;
  }
}

export function checkInputs(spec, types) {
  const id = spec.category + '/' + spec.name;
  const slots = spec.orderedInputs;
  if (slots && (slots.length !== types.length || slots.some((allowed,i)=>!allowed.includes(types[i])))) {
    throw Error(id+' expects '+slots.map(slot=>slot.join(' or ')).join(' then '));
  }
  for (const type of types) {
    if (!spec.inputTypes.includes('binary') && !spec.inputTypes.includes(type)) throw Error(id+' cannot accept '+type);
  }
}

export function parameters(definition, supplied = {}) {
  const params = {};
  for (const field of definition.params) {
    const value = supplied[field.name] ?? field.default;
    if (value === undefined || (value === '' && field.required)) {
      if (field.required) throw new Error('Missing parameter: ' + field.name);
      continue;
    }
    if (field.options ? !field.options.includes(value) :
        field.type === 'number' ? !Number.isFinite(value) || value < field.min || value > field.max :
        typeof value !== field.type) throw new Error('Invalid parameter: ' + field.name);
    params[field.name] = value;
  }
  return params;
}
