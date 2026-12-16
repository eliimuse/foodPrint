import { DayOfWeek, MealPrepRequirement, MealType, MLPredictionResult } from '../types';

const ML_API_URL = import.meta.env.VITE_ML_API_URL || '';

export interface GetPredictionParams {
  mealDate?: string;
  mealType: MealType;
  confirmedCount: number;
  dayOfWeek?: DayOfWeek;
}

/**
 * Synchronous fallback formula for the mock prediction model:
 * predicted_turnout = round(confirmed_count * 0.9)
 */
export function computeMockPredictedTurnout(confirmedCount: number): number {
  if (confirmedCount <= 0) return 0;
  return Math.round(confirmedCount * 0.9);
}

/**
 * Service function returning predicted turnout and prep recommendations.
 * Calls the external FastAPI ML service if VITE_ML_API_URL is configured,
 * otherwise returns the standard mock: predicted_turnout = confirmed_count * 0.9.
 */
export async function getPrediction(
  params: GetPredictionParams
): Promise<MLPredictionResult> {
  const { mealDate, mealType, confirmedCount, dayOfWeek } = params;

  if (confirmedCount <= 0) {
    return {
      meal_type: mealType,
      confirmed_count: 0,
      predicted_turnout: 0,
      confidence_interval: [0, 0],
      predicted_waste_kg_without_prep_adjustment: 0,
      recommended_prep_servings: 0,
      is_ml_service_active: false,
    };
  }

  if (ML_API_URL) {
    try {
      const response = await fetch(`${ML_API_URL}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meal_date: mealDate,
          confirmed_count: confirmedCount,
          meal_type: mealType,
          day_of_week: dayOfWeek || 'Monday',
        }),
      });

      if (response.ok) {
        const data = await response.json();
        const predicted = Math.round(data.predicted_turnout ?? confirmedCount * 0.9);
        const recommendedServings = Math.round(
          data.recommended_prep_servings ?? predicted
        );
        const wasteSavedKg = Math.max(0, (confirmedCount - predicted) * 0.45);

        return {
          meal_type: mealType,
          confirmed_count: confirmedCount,
          predicted_turnout: predicted,
          confidence_interval: [
            Math.max(0, Math.round(predicted * 0.95)),
            Math.round(predicted * 1.05),
          ],
          predicted_waste_kg_without_prep_adjustment:
            Math.round(wasteSavedKg * 10) / 10,
          recommended_prep_servings: recommendedServings,
          is_ml_service_active: true,
        };
      }
    } catch {
      // Graceful fallback to mock below
    }
  }

  // Mock prediction model: predicted_turnout = confirmed_count * 0.9
  const predicted = computeMockPredictedTurnout(confirmedCount);
  const wasteSavedKg = Math.max(0, (confirmedCount - predicted) * 0.45);

  return {
    meal_type: mealType,
    confirmed_count: confirmedCount,
    predicted_turnout: predicted,
    confidence_interval: [
      Math.max(0, Math.round(predicted * 0.95)),
      Math.round(predicted * 1.05),
    ],
    predicted_waste_kg_without_prep_adjustment: Math.round(wasteSavedKg * 10) / 10,
    recommended_prep_servings: predicted,
    is_ml_service_active: false,
  };
}

/**
 * Backward-compatible alias for getPrediction()
 */
export async function predictMealTurnout(
  mealType: MealType,
  confirmedCount: number,
  dayOfWeek?: DayOfWeek
): Promise<MLPredictionResult> {
  return getPrediction({ mealType, confirmedCount, dayOfWeek });
}

/**
 * Calculates raw kitchen ingredient prep requirements based on recommended servings
 */
export function calculateKitchenPrepRequirements(
  mealType: MealType,
  recommendedServings: number
): MealPrepRequirement[] {
  if (recommendedServings <= 0) return [];

  const roundTo1Decimal = (val: number) => Math.round(val * 10) / 10;

  switch (mealType) {
    case 'breakfast':
      return [
        {
          ingredient: 'Rice / Semolina (Suji/Poha)',
          category: 'grain',
          unit: 'kg',
          perPersonAmount: 90,
          recommendedTotal: roundTo1Decimal((recommendedServings * 90) / 1000),
        },
        {
          ingredient: 'Potatoes & Onions',
          category: 'vegetable',
          unit: 'kg',
          perPersonAmount: 70,
          recommendedTotal: roundTo1Decimal((recommendedServings * 70) / 1000),
        },
        {
          ingredient: 'Milk for Tea / Coffee',
          category: 'dairy',
          unit: 'liters',
          perPersonAmount: 120,
          recommendedTotal: roundTo1Decimal((recommendedServings * 120) / 1000),
        },
        {
          ingredient: 'Peanuts & Spices',
          category: 'pulse',
          unit: 'kg',
          perPersonAmount: 20,
          recommendedTotal: roundTo1Decimal((recommendedServings * 20) / 1000),
        },
      ];

    case 'lunch':
      return [
        {
          ingredient: 'Raw Basmati Rice',
          category: 'grain',
          unit: 'kg',
          perPersonAmount: 85,
          recommendedTotal: roundTo1Decimal((recommendedServings * 85) / 1000),
        },
        {
          ingredient: 'Wheat Atta (Whole Wheat Flour)',
          category: 'grain',
          unit: 'kg',
          perPersonAmount: 65,
          recommendedTotal: roundTo1Decimal((recommendedServings * 65) / 1000),
        },
        {
          ingredient: 'Raw Dal (Toor / Moong / Chana)',
          category: 'pulse',
          unit: 'kg',
          perPersonAmount: 40,
          recommendedTotal: roundTo1Decimal((recommendedServings * 40) / 1000),
        },
        {
          ingredient: 'Fresh Seasonal Vegetables',
          category: 'vegetable',
          unit: 'kg',
          perPersonAmount: 130,
          recommendedTotal: roundTo1Decimal((recommendedServings * 130) / 1000),
        },
        {
          ingredient: 'Curd / Yogurt',
          category: 'dairy',
          unit: 'liters',
          perPersonAmount: 80,
          recommendedTotal: roundTo1Decimal((recommendedServings * 80) / 1000),
        },
      ];

    case 'snacks':
      return [
        {
          ingredient: 'Snack Base (Potatoes / Bread / Pav)',
          category: 'grain',
          unit: 'kg',
          perPersonAmount: 110,
          recommendedTotal: roundTo1Decimal((recommendedServings * 110) / 1000),
        },
        {
          ingredient: 'Fresh Milk (Masala Chai)',
          category: 'dairy',
          unit: 'liters',
          perPersonAmount: 140,
          recommendedTotal: roundTo1Decimal((recommendedServings * 140) / 1000),
        },
        {
          ingredient: 'Mint, Coriander & Chutneys',
          category: 'vegetable',
          unit: 'kg',
          perPersonAmount: 30,
          recommendedTotal: roundTo1Decimal((recommendedServings * 30) / 1000),
        },
      ];

    case 'dinner':
      return [
        {
          ingredient: 'Raw Basmati Rice (Jeera / Pulav)',
          category: 'grain',
          unit: 'kg',
          perPersonAmount: 80,
          recommendedTotal: roundTo1Decimal((recommendedServings * 80) / 1000),
        },
        {
          ingredient: 'Wheat Atta for Roti / Naan',
          category: 'grain',
          unit: 'kg',
          perPersonAmount: 70,
          recommendedTotal: roundTo1Decimal((recommendedServings * 70) / 1000),
        },
        {
          ingredient: 'Fresh Paneer / Cottage Cheese',
          category: 'dairy',
          unit: 'kg',
          perPersonAmount: 60,
          recommendedTotal: roundTo1Decimal((recommendedServings * 60) / 1000),
        },
        {
          ingredient: 'Black Dal / Rajma / Chana',
          category: 'pulse',
          unit: 'kg',
          perPersonAmount: 40,
          recommendedTotal: roundTo1Decimal((recommendedServings * 40) / 1000),
        },
        {
          ingredient: 'Gravy Base (Tomatoes, Onions, Cashews)',
          category: 'vegetable',
          unit: 'kg',
          perPersonAmount: 110,
          recommendedTotal: roundTo1Decimal((recommendedServings * 110) / 1000),
        },
      ];
  }
}
