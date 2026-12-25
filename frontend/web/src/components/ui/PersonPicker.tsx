"use client";

import { usePeopleOptions, type PeopleOptions } from "@/lib/people-search";
import { Picker } from "./Picker";

/**
 * A `Picker` whose options are the workspace's people: the one way to choose a person from a dropdown (assignee,
 * approver, owner, a "by person" filter). In a workspace larger than the directory's first page, typing in its filter
 * box searches the server; the current value is listed and named even when it is not on that page.
 */
export function PersonPicker({ selected, lead, include, option, rank, ...picker }: Omit<React.ComponentProps<typeof Picker>, "options" | "onQuery" | "loading"> & PeopleOptions) {
  const people = usePeopleOptions({ selected: selected ?? [picker.value], lead, include, option, rank });
  return <Picker {...picker} {...people.picker} />;
}
