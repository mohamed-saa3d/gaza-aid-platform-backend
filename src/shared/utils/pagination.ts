import { AppError } from '../errors/app-error';

function positive(value: unknown, fallback: number, max: number, name: string) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > max) {
    throw new AppError(`Invalid ${name}. Expected an integer from 1 to ${max}`, 400);
  }
  return Number(value);
}

export const parsePage = (value: unknown, fallback = 1) => positive(value, fallback, 100000, 'page');
export const parseLimit = (value: unknown, fallback = 10) => positive(value, fallback, 100, 'limit');
