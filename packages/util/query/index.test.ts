import { cleanUp, format, parse } from './index';

describe('query cleanUp', () => {
  it('returns empty string for empty inputs', () => {
    expect(cleanUp('')).toEqual('');
    expect(cleanUp()).toEqual('');
    expect(cleanUp(null)).toEqual('');
    expect(cleanUp(<any>false)).toEqual('');
  })

  it('removes line breaks from simple select query', () => {
    const query = `
select
  *
from
  table
    `;
    expect(cleanUp(query)).toEqual('select * from table')
  });

  it('removes comments from queries', () => {
    const query = `
select
  * -- here is a comment
  /**
   * multiline comment
   */
from
  table
    `;
    expect(cleanUp(query)).toEqual('select * from table')
  });

  it('don`t change inline queries', () => {
    const query = `udpate tablename set value = 2, value2 = 'string' where id = 1`;
    expect(cleanUp(query)).toEqual(query);
  });
});

describe('query parse', () => {
  it('parses single query string to array', () => {
    let query = `select
  * -- here is a comment
  /**
   * multiline comment
   */
from
  table`;
    expect(parse(query)).toEqual([query]);
    expect(parse(query, 'mysql')).toEqual([query]);
    expect(parse(query, 'pg')).toEqual([query]);
    const mssqlQuery = `${query};
GO`
    expect(parse(mssqlQuery, 'mssql')).toEqual([`${query};`]);
  });

  it('parses muliple query string to array of queries', () => {
    let query = `select
  *
from
  table;`;
    expect(parse(`${query}\n${query}`)).toEqual([query, query]);
    expect(parse(`${query}\n${query}`, 'mysql')).toEqual([query, query]);
    expect(parse(`${query}\n${query}`, 'pg')).toEqual([query, query]);
    expect(parse(`${query}\n${query}`, 'mssql')).toEqual([query, query]);
    const mssqlQuery = `${query}
GO

${query}
GO`
    expect(parse(mssqlQuery, 'mssql')).toEqual([query, query]);
  });
});

describe('format with DELIMITER', () => {
  const opts = { reservedWordCase: 'upper' as const, linesBetweenQueries: 2 };

  it('leaves queries without DELIMITER untouched by the delimiter logic', () => {
    expect(format('select 1; select 2;', opts)).toEqual('SELECT 1;\n\nSELECT 2;');
  });

  it('keeps DELIMITER lines and custom delimiters on their own', () => {
    const query = [
      'select 1;',
      'DELIMITER //',
      'create procedure a() begin select 1; end //',
      'create procedure b() begin select 2; end//',
      'DELIMITER ;',
      'select 3;',
      '',
    ].join('\n');
    const result = format(query, opts);
    expect(result).toMatch(/^DELIMITER \/\/\nCREATE PROCEDURE a\(\)/m);
    expect(result).toMatch(/^END \/\/$/m);
    expect(result).toMatch(/^DELIMITER ;\nSELECT 3;\n$/m);
    expect(result).not.toMatch(/\/\/ *CREATE|\/\/ *DELIMITER|DELIMITER;/);
    expect(result.match(/^END \/\/$/gm)).toHaveLength(2);
  });

  it('does not let a trailing line comment swallow the delimiter', () => {
    const result = format('DELIMITER $$\nselect 1 -- note\n$$\nDELIMITER ;\n', opts);
    expect(result).toMatch(/-- note\n\$\$/);
  });
});
