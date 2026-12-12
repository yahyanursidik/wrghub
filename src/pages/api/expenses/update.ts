import { expenseUpdateInput } from '../../../services/expense-input';
import { updateExpense } from '../../../services/expense-operations.service';
import { mutation } from '../../../services/operational-mutation';

export const POST = mutation(expenseUpdateInput,({id,expenseId,...patch},actor)=>updateExpense((id || expenseId)!,patch,actor));
