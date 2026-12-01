import { ISettings } from '@sqltools/types';
import formatter from '@sqltools/formatter/src/sqlFormatter';
import multipleQueriesParse from './parse';

/**
 * Parse multiple queries to an array of queries
 *
 * @export
 * @param {string} query
 * @param {('pg' | 'mysql' | 'mssql')} [driver='mysql']
 * @param {string} [delimiter=';']
 * @returns {string[]}
 */
export function parse(query: string, driver: 'pg' | 'mysql' | 'mssql' | 'cql' = 'mysql'): string[] {
  return multipleQueriesParse(query, driver);
  // return fixedQuery.split(/\s*;\s*(?=([^']*'[^']*')*[^']*$)/g).filter((v) => !!v && !!`${v}`.trim()).map(v => `${v};`);
}
/**
 * Removes comments and line breaks from query
 *
 * @export
 * @param {string} [query='']
 * @returns
 */
export function cleanUp(query: string = '') {
  if (!query) return '';

  return query.toString().replace('\t', '  ')
    .replace(/(--.*)|(((\/\*)+?[\w\W]+?(\*\/)+))/gmi, '')
    .split(/\r\n|\n/gi)
    .map(v => v.trim())
    .filter(Boolean)
    .join(' ')
    .trim();
}

/**
 * Formats generated insert queries 
 *
 * @export
 * @param {string} insertQuery
 * @param {ISettings['format']} [formatOptions]
 * @returns {string}
 */
export function formatInsertQuery(
  insertQuery: string,
  formatOptions?: ISettings['format'],
): string {
  return format(`${insertQuery.substr(0, Math.max(0, insertQuery.length - 2))});`, formatOptions)
  .replace(/'\${(\d+):([\w\s]+):((int|bool|num|real)[\w\s]*)}'/gi, (_, pos, colName, type) => `\${${pos}:${colName.trim()}:${type.trim()}}`)
  .concat('$0');
}

export function extractConnName(query: string) {
  return ((query.match(/@conn\s*(.+)$/m) || [])[1] || '').trim() || null;
}

export function extractCommentVariables(query: string): { [key: string]: string } {
  const variables: { [key: string]: string } = {};
  const regex = /@var\s+(.+?)\s*=\s*(.+?)\s*$/gm;
  
  let match;
  while ((match = regex.exec(query)) !== null) {
    const [, key, value] = match;
    variables[key] = value.trim();
  }
  
  return variables;
}

export function getQueryParameters(query: string, regexStr: string) {
  if (!query || !regexStr) return [];

  const regex = new RegExp(regexStr, 'g');

  const paramsMap: { [k: string]: { param: string; string: string; varName?: string }} = {};

  let match;
  while ((match = regex.exec(query)) !== null) {
    const queryPart = query.substring(Math.max(0, regex.lastIndex - 15), Math.min(query.length, regex.lastIndex + 15)).replace(/[\r\n]/g, '').replace(/\s+/g, ' ').trim();
    if (!paramsMap[match[0]]) {
      paramsMap[match[0]] = {
        param: match[0],
        string: `...${queryPart}...`,
      };

      if (match[1]) {
        paramsMap[match[0]].varName = match[1]
      }
    }
  }
  return Object.values(paramsMap);
}


const dollarRegex = /\$([^\s]+)/gi;
/**
 * Format query with vscode snippet parameters
 * @param query
 * @param originalQuery
 */
function fixParameters(query: string, originalQuery: string) {
  if (!dollarRegex.test(originalQuery)) return query;
  const matches = originalQuery.match(dollarRegex) || [];

  return matches.reduce((text, match) => {
    const matchEscaped = match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return text.replace(new RegExp('\\\$' + ' +' + matchEscaped.substr(2), 'g'), match.replace(/\$/g, '$$$$'));
  }, query);
}

type FormatOptions = Partial<{ insertSpaces: boolean, tabSize: number, reservedWordCase: 'upper' | 'lower', linesBetweenQueries: number | 'preserve' }>;

const delimiterLineRegex = /^[ \t]*DELIMITER[ \t]+(\S+)[ \t]*$/i;

/**
 * Format SQL, respecting MySQL `DELIMITER x` directives.
 * Each DELIMITER line is kept on its own line and statements inside a custom-delimiter
 * block are formatted one at a time, so the delimiter is never merged into surrounding code.
 */
export function format(query: string, formatOptions: FormatOptions = {}) {
  if (!/^[ \t]*DELIMITER[ \t]+\S+[ \t]*$/im.test(query)) return formatStatements(query, formatOptions);

  const nl = /\r\n/.test(query) ? '\r\n' : '\n';
  const lines = formatOptions.linesBetweenQueries;
  const gap = nl.repeat(typeof lines === 'number' ? Math.max(1, lines) : lines === 'preserve' ? 2 : 1);
  const fmt = (s: string) => formatStatements(s, formatOptions).trim();
  const out: { text: string, tight?: boolean }[] = [];
  let delimiter = ';';
  let buffer: string[] = [];

  const flush = () => {
    const text = buffer.join('\n');
    buffer = [];
    if (!text.trim()) return;
    if (delimiter === ';') {
      out.push({ text: fmt(text) });
      return;
    }
    const escaped = delimiter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = text.split(new RegExp(escaped + '[ \\t]*(?=\\r?\\n|$)'));
    const last = parts.pop();
    for (const part of parts) {
      if (!part.trim()) {
        out.push({ text: delimiter });
        continue;
      }
      const formatted = fmt(part);
      // A trailing line comment would swallow the delimiter, so put it on its own line then
      out.push({ text: formatted + (/(--|#)[^\n]*$/.test(formatted) ? nl : ' ') + delimiter });
    }
    if (last.trim()) out.push({ text: fmt(last) });
  };

  for (const line of query.split(/\r?\n/)) {
    const match = delimiterLineRegex.exec(line);
    if (match) {
      flush();
      out.push({ text: `DELIMITER ${match[1]}`, tight: true });
      delimiter = match[1];
    } else {
      buffer.push(line);
    }
  }
  flush();

  const result = out.map((o, i) => o.text + (i < out.length - 1 ? (o.tight ? nl : gap) : '')).join('');
  return result + (/\r?\n$/.test(query) ? nl : '');
}

function formatStatements(query: string, formatOptions: FormatOptions = {}) {
  const { reservedWordCase = null, insertSpaces = true, tabSize = 2, ...opts } = formatOptions;
  return fixParameters(formatter.format(query, {
    ...opts,
    indent: insertSpaces ? ' '.repeat(tabSize) : '\t',
    reservedWordCase,
  }), query);
}