// Icons a person can pick for a gang, a spot or a meal: the same ones as in the app (ui/icons/IconChoices.kt).
import { h, icon } from "./ui.js";

export const GANG_ICONS = [["groups", "Gang"], ["local_fire_department", "Fire"], ["restaurant", "Food"], ["celebration", "Party"], ["sports_cricket", "Cricket"], ["sports_esports", "Gaming"],
  ["nightlife", "Nights"], ["rocket_launch", "Rocket"], ["coffee", "Coffee"], ["school", "Study"], ["music_note", "Music"], ["pets", "Pets"]];
export const SPOT_ICONS = [["location_on", "Spot"], ["local_library", "Library"], ["restaurant", "Canteen"], ["coffee", "Cafe"], ["home", "Home"], ["apartment", "Hostel"],
  ["sports_basketball", "Courts"], ["theater_comedy", "Auditorium"], ["science", "Labs"], ["computer", "Computer centre"], ["park", "Lawns"], ["school", "Campus"]];
export const FOOD_ICONS = [["lunch_dining", "Burger"], ["ramen_dining", "Noodles"], ["local_pizza", "Pizza"], ["fastfood", "Fast food"], ["bakery_dining", "Bakery"], ["set_meal", "Thali"],
  ["coffee", "Chai or coffee"], ["icecream", "Dessert"]];
/** Old rows have an emoji instead of a name: those get the first one. */
export const iconOf = (list, key) => (list.some(([k]) => k === key) ? key : list[0][0]);

/** A grid to choose from; [value] on it is the chosen one. */
export function iconPick(list, chosen = list[0][0]) {
  const el = h("div.icon-pick", { role: "radiogroup", ariaLabel: "Icon" }, list.map(([key, label]) => h("button", { type: "button", role: "radio", ariaLabel: label, title: label, ariaChecked: String(key === chosen), onclick: (e) => {
    el.value = key;
    for (const b of el.children) b.ariaChecked = String(b === e.currentTarget);
  } }, icon(key))));
  el.value = chosen;
  return el;
}
/** Ideas for a text field that still takes anything. */
export function suggest(input, id, list) {
  input.setAttribute("list", id);
  return [input, h("datalist", { id }, list.map((value) => h("option", { value })))];
}
