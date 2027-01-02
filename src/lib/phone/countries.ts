/**
 * Dial codes and how many digits a mobile number has after them. One row per
 * dial code, so a stored number always reads back to the same row. `min`/`max`
 * are left out where the country's own plan varies; then only the world-wide
 * limit of 15 digits applies.
 */
export type Country = { dial: string; name: string; min: number; max: number; example?: string };

const row = (dial: string, name: string, min?: number, max?: number, example?: string): Country => ({
  dial, name, min: min ?? 6, max: max ?? min ?? 15 - dial.length, example,
});

/** Where most clients living abroad are; listed first, after India. */
const FIRST: Country[] = [
  row("91", "India", 10, 10, "98765 43210"),
  row("971", "United Arab Emirates (UAE)", 9, 9, "50 123 4567"),
  row("1", "USA / Canada", 10, 10, "201 555 0123"),
  row("44", "United Kingdom (UK)", 10, 10, "7400 123456"),
  row("61", "Australia", 9, 9, "412 345 678"),
  row("65", "Singapore", 8, 8, "8123 4567"),
  row("64", "New Zealand", 8, 10),
  row("974", "Qatar", 8),
  row("965", "Kuwait", 8),
  row("968", "Oman", 8),
  row("973", "Bahrain", 8),
  row("966", "Saudi Arabia", 9),
];

const REST: Country[] = [
  row("93", "Afghanistan", 9), row("355", "Albania", 9), row("213", "Algeria", 9), row("376", "Andorra"),
  row("244", "Angola", 9), row("54", "Argentina", 10, 11), row("374", "Armenia", 8), row("297", "Aruba", 7),
  row("43", "Austria", 7, 13), row("994", "Azerbaijan", 9), row("880", "Bangladesh", 10), row("375", "Belarus", 9),
  row("32", "Belgium", 9), row("501", "Belize", 7), row("229", "Benin", 8, 10), row("975", "Bhutan", 8),
  row("591", "Bolivia", 8), row("387", "Bosnia and Herzegovina", 8, 9), row("267", "Botswana", 8), row("55", "Brazil", 10, 11),
  row("673", "Brunei", 7), row("359", "Bulgaria", 8, 9), row("226", "Burkina Faso", 8), row("257", "Burundi", 8),
  row("855", "Cambodia", 8, 9), row("237", "Cameroon", 9), row("238", "Cape Verde", 7), row("236", "Central African Republic", 8),
  row("235", "Chad", 8), row("56", "Chile", 9), row("86", "China", 11), row("57", "Colombia", 10),
  row("269", "Comoros", 7), row("242", "Congo (Brazzaville)", 9), row("243", "Congo (Kinshasa)", 9), row("682", "Cook Islands"),
  row("506", "Costa Rica", 8), row("385", "Croatia", 8, 9), row("53", "Cuba", 8), row("599", "Curacao / Bonaire", 7, 8),
  row("357", "Cyprus", 8), row("420", "Czech Republic", 9), row("45", "Denmark", 8), row("253", "Djibouti", 8),
  row("593", "Ecuador", 9), row("20", "Egypt", 10), row("503", "El Salvador", 8), row("240", "Equatorial Guinea", 9),
  row("291", "Eritrea", 7), row("372", "Estonia", 7, 8), row("268", "Eswatini", 8), row("251", "Ethiopia", 9),
  row("500", "Falkland Islands"), row("298", "Faroe Islands", 6), row("679", "Fiji", 7), row("358", "Finland", 6, 11),
  row("33", "France", 9), row("594", "French Guiana", 9), row("689", "French Polynesia", 8), row("241", "Gabon", 7, 9),
  row("220", "Gambia", 7), row("995", "Georgia", 9), row("49", "Germany", 10, 11), row("233", "Ghana", 9),
  row("350", "Gibraltar", 8), row("30", "Greece", 10), row("299", "Greenland", 6), row("590", "Guadeloupe", 9),
  row("502", "Guatemala", 8), row("224", "Guinea", 9), row("245", "Guinea-Bissau", 7, 9), row("592", "Guyana", 7),
  row("509", "Haiti", 8), row("504", "Honduras", 8), row("852", "Hong Kong", 8), row("36", "Hungary", 9),
  row("354", "Iceland", 7), row("62", "Indonesia", 9, 12), row("98", "Iran", 10), row("964", "Iraq", 10),
  row("353", "Ireland", 9), row("972", "Israel", 9), row("39", "Italy", 9, 10), row("225", "Ivory Coast", 10),
  row("81", "Japan", 10), row("962", "Jordan", 9), row("254", "Kenya", 9), row("686", "Kiribati"),
  row("383", "Kosovo", 8), row("996", "Kyrgyzstan", 9), row("856", "Laos", 8, 10), row("371", "Latvia", 8),
  row("961", "Lebanon", 7, 8), row("266", "Lesotho", 8), row("231", "Liberia", 7, 9), row("218", "Libya", 9),
  row("423", "Liechtenstein"), row("370", "Lithuania", 8), row("352", "Luxembourg", 9), row("853", "Macau", 8),
  row("261", "Madagascar", 9), row("265", "Malawi", 9), row("60", "Malaysia", 9, 10), row("960", "Maldives", 7),
  row("223", "Mali", 8), row("356", "Malta", 8), row("692", "Marshall Islands", 7), row("596", "Martinique", 9),
  row("222", "Mauritania", 8), row("230", "Mauritius", 7, 8), row("52", "Mexico", 10), row("691", "Micronesia", 7),
  row("373", "Moldova", 8), row("377", "Monaco", 8, 9), row("976", "Mongolia", 8), row("382", "Montenegro", 8),
  row("212", "Morocco", 9), row("258", "Mozambique", 9), row("95", "Myanmar", 7, 10), row("264", "Namibia", 9),
  row("674", "Nauru", 7), row("977", "Nepal", 10), row("31", "Netherlands", 9), row("687", "New Caledonia", 6),
  row("505", "Nicaragua", 8), row("227", "Niger", 8), row("234", "Nigeria", 10), row("850", "North Korea"),
  row("389", "North Macedonia", 8), row("47", "Norway", 8), row("92", "Pakistan", 10), row("680", "Palau", 7),
  row("970", "Palestine", 9), row("507", "Panama", 8), row("675", "Papua New Guinea", 8), row("595", "Paraguay", 9),
  row("51", "Peru", 9), row("63", "Philippines", 10), row("48", "Poland", 9), row("351", "Portugal", 9),
  row("262", "Reunion / Mayotte", 9), row("40", "Romania", 9), row("7", "Russia / Kazakhstan", 10), row("250", "Rwanda", 9),
  row("685", "Samoa", 7), row("378", "San Marino"), row("239", "Sao Tome and Principe", 7), row("221", "Senegal", 9),
  row("381", "Serbia", 8, 9), row("248", "Seychelles", 7), row("232", "Sierra Leone", 8), row("421", "Slovakia", 9),
  row("386", "Slovenia", 8), row("677", "Solomon Islands", 7), row("252", "Somalia", 7, 9), row("27", "South Africa", 9),
  row("82", "South Korea", 9, 10), row("211", "South Sudan", 9), row("34", "Spain", 9), row("94", "Sri Lanka", 9),
  row("249", "Sudan", 9), row("597", "Suriname", 7), row("46", "Sweden", 9), row("41", "Switzerland", 9),
  row("963", "Syria", 9), row("886", "Taiwan", 9), row("992", "Tajikistan", 9), row("255", "Tanzania", 9),
  row("66", "Thailand", 9), row("670", "Timor-Leste", 8), row("228", "Togo", 8), row("676", "Tonga", 7),
  row("216", "Tunisia", 8), row("90", "Turkey", 10), row("993", "Turkmenistan", 8), row("688", "Tuvalu"),
  row("256", "Uganda", 9), row("380", "Ukraine", 9), row("598", "Uruguay", 8), row("998", "Uzbekistan", 9),
  row("678", "Vanuatu", 7), row("58", "Venezuela", 10), row("84", "Vietnam", 9), row("967", "Yemen", 9),
  row("260", "Zambia", 9), row("263", "Zimbabwe", 9),
];

export const COUNTRIES: Country[] = [...FIRST, ...REST];
export const INDIA = "91";
const BY_DIAL = new Map(COUNTRIES.map((c) => [c.dial, c]));
export const countryOf = (dial: string): Country => BY_DIAL.get(dial) ?? BY_DIAL.get(INDIA)!;

/** The dial code these international digits start with. No dial code begins with another. */
export function dialOf(digits: string): string | null {
  for (let n = 1; n <= 3; n++) if (BY_DIAL.has(digits.slice(0, n))) return digits.slice(0, n);
  return null;
}
