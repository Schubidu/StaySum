import type {Example} from "./contract.mjs";
export type QuarantineRow={example:string;status:"pending"|"approved"|"rejected";received_day:string};
export type ReviewEntry={example:Example;key:string;status:QuarantineRow["status"];blockers:string[]};
export function isReviewStatus(value:unknown):value is QuarantineRow["status"];
export function phraseKey(tokens:string[]):string;
export function reviewSnapshot(input:unknown):ReviewEntry[];
export function approvedExamples(input:unknown):Example[];
