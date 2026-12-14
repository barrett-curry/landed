'use strict'

// Rough regions for the broad programs. Being in the region does not make a country a
// beneficiary, it only decides whether the program is worth asking about.
const SUB_SAHARAN_AFRICA = 'AO BJ BW BF BI CV CM CF TD KM CG CD CI DJ GQ ER SZ ET GA GM GH GN GW KE LS LR MG MW ML MR MU MZ NA NE NG RW ST SN SC SL SO ZA SS SD TZ TG UG ZM ZW'.split(' ')
const CARIBBEAN_BASIN = 'AG AW BS BB BZ VG CW DM GD GY HT JM MS KN LC VC TT'.split(' ')
const ANDEAN = 'BO CO EC PE'.split(' ')

// The least developed beneficiaries, the only countries the A+ rate is for.
const LEAST_DEVELOPED = 'AF AO BJ BT BF MM BI KH CF TD KM CD DJ ET GM GN GW HT KI LS LR MG MW ML MR MZ NP NE RW WS ST SN SL SB SO SS TZ TL TG TV UG VU YE ZM'.split(' ')

// Countries the Generalized System of Preferences does not cover: developed economies and
// countries that were never in it or were removed.
const NOT_GSP = ('US CA MX GB CH NO IS LI JP KR AU NZ SG HK TW MO IL CN RU BY CU KP IR SY IN TR VN MY SA AE QA KW BH OM BN CL ' +
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE').split(' ')

// Special rate programs as coded in the schedule's special column (General Note 3(c)).
// countries is set for agreements with named partners. The broad programs cover lists of
// developing countries that change, and some have lapsed, so those are offered as possible only.
const PROGRAMS = {
  'AU': { name: 'the US-Australia Free Trade Agreement', countries: ['AU'] },
  'BH': { name: 'the US-Bahrain Free Trade Agreement', countries: ['BH'] },
  'CL': { name: 'the US-Chile Free Trade Agreement', countries: ['CL'] },
  'CO': { name: 'the US-Colombia Trade Promotion Agreement', countries: ['CO'] },
  'IL': { name: 'the US-Israel Free Trade Area', countries: ['IL'] },
  'JO': { name: 'the US-Jordan Free Trade Agreement', countries: ['JO'] },
  'JP': { name: 'the US-Japan Trade Agreement', countries: ['JP'] },
  'KR': { name: 'the US-Korea Free Trade Agreement', countries: ['KR'] },
  'MA': { name: 'the US-Morocco Free Trade Agreement', countries: ['MA'] },
  'OM': { name: 'the US-Oman Free Trade Agreement', countries: ['OM'] },
  'PA': { name: 'the US-Panama Trade Promotion Agreement', countries: ['PA'] },
  'PE': { name: 'the US-Peru Trade Promotion Agreement', countries: ['PE'] },
  'SG': { name: 'the US-Singapore Free Trade Agreement', countries: ['SG'] },
  'S': { name: 'the US-Mexico-Canada Agreement (USMCA)', countries: ['CA', 'MX'] },
  'S+': { name: 'the US-Mexico-Canada Agreement (USMCA)', countries: ['CA', 'MX'] },
  'P': { name: 'the Dominican Republic-Central America Free Trade Agreement', countries: ['CR', 'DO', 'SV', 'GT', 'HN', 'NI'] },
  'P+': { name: 'the Dominican Republic-Central America Free Trade Agreement', countries: ['CR', 'DO', 'SV', 'GT', 'HN', 'NI'] },
  'NP': { name: 'the Nepal Preference Program', countries: ['NP'] },

  'A': { name: 'the Generalized System of Preferences', broad: true, excludes: NOT_GSP },
  'A*': { name: 'the Generalized System of Preferences', broad: true, excludes: NOT_GSP },
  'A+': { name: 'the Generalized System of Preferences for least developed countries', broad: true, region: LEAST_DEVELOPED },
  'D': { name: 'the African Growth and Opportunity Act', broad: true, region: SUB_SAHARAN_AFRICA },
  'E': { name: 'the Caribbean Basin Economic Recovery Act', broad: true, region: CARIBBEAN_BASIN },
  'E*': { name: 'the Caribbean Basin Economic Recovery Act', broad: true, region: CARIBBEAN_BASIN },
  'R': { name: 'the Caribbean Basin Trade Partnership Act', broad: true, region: CARIBBEAN_BASIN },
  'J': { name: 'the Andean Trade Preference Act', broad: true, region: ANDEAN },
  'J*': { name: 'the Andean Trade Preference Act', broad: true, region: ANDEAN },
  'J+': { name: 'the Andean Trade Preference Act', broad: true, region: ANDEAN },

  'B': { name: 'the Automotive Products Trade Act', product: true },
  'C': { name: 'the Agreement on Trade in Civil Aircraft', product: true },
  'K': { name: 'the Agreement on Trade in Pharmaceutical Products', product: true },
  'L': { name: 'the Uruguay Round Concessions on Intermediate Chemicals for Dyes', product: true }
}

// Countries without normal trade relations, whose goods pay the column 2 rate.
const COLUMN_2 = ['BY', 'CU', 'KP', 'RU']

// Splits a special column into its groups, e.g. "Free (AU,BH) 4% (JP)" into
// [{ rate: 'Free', codes: ['AU', 'BH'] }, { rate: '4%', codes: ['JP'] }].
function parseSpecial(text) {
  const groups = []
  for (const match of String(text || '').matchAll(/([^()]+?)\s*\(([^)]+)\)/g)) {
    groups.push({ rate: match[1].trim(), codes: match[2].split(',').map((code) => code.trim()).filter(Boolean) })
  }
  return groups
}

// The special rates on a line that goods made in this country could claim.
// Agreements with named partners are matched to the country. Broad programs are listed as
// possible, since whether a country is on the list is not something this checks.
function preferencesFor(special, origin) {
  const country = String(origin || '').toUpperCase()
  const found = new Map()

  for (const group of parseSpecial(special)) {
    for (const code of group.codes) {
      const program = PROGRAMS[code]
      if (!program || program.product) continue
      if (program.countries && !program.countries.includes(country)) continue
      if (program.region && !program.region.includes(country)) continue
      if (program.excludes && program.excludes.includes(country)) continue
      if (found.has(program.name)) continue
      found.set(program.name, { code, name: program.name, rate: group.rate, certain: Boolean(program.countries) })
    }
  }

  return [...found.values()].sort((a, b) => Number(b.certain) - Number(a.certain))
}

module.exports = { COLUMN_2, parseSpecial, preferencesFor }
