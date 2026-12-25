// api/src/data/first-foods-catalog.ts
//
// The built-in library of common first foods (issue #139), code-resident like
// the formula catalog (api/src/data/formula-catalog.ts) and the vaccination
// schedule. It is *data*, not a migration: a family's own dishes live in
// `custom_foods`, and this list is merged over (never written back) at read
// time, so a future release can grow it without touching any household's DB.
//
// Each entry carries what a caregiver needs to log and to advise on a food:
// the food group, the subset of the 9 major allergens it contains, whether it
// is iron-rich, the earliest age to offer it, an optional safety warning
// (botulism on honey under 12 months, choking hazards from whole nuts to round
// foods), and serving tips for the three age bands — always a spoon/mash form
// plus a finger-food form where one exists.

export const MAJOR_ALLERGENS = [
	'peanut',
	'egg',
	'milk',
	'wheat',
	'soy',
	'tree_nut',
	'fish',
	'shellfish',
	'sesame',
] as const;

export type MajorAllergen = (typeof MAJOR_ALLERGENS)[number];

export type FoodGroup =
	| 'fruit'
	| 'vegetable'
	| 'grain'
	| 'protein'
	| 'dairy'
	| 'legume'
	| 'nut_seed'
	| 'herb_spice'
	| 'other';

export const FOOD_GROUPS = [
	'fruit',
	'vegetable',
	'grain',
	'protein',
	'dairy',
	'legume',
	'nut_seed',
	'herb_spice',
	'other',
] as const;

export type MinAgeMonths = 6 | 9 | 12;

export interface ServingTips {
	/** Spoonable / mashed preparation for this age band. */
	mash: string;
	/** Finger-food preparation, when one applies at this age. */
	finger?: string;
}

export interface FirstFood {
	/** Stable slug, e.g. 'avocado'. */
	code: string;
	name: string;
	group: FoodGroup;
	/** The major allergens this food carries (never unlabelled). */
	allergens: MajorAllergen[];
	ironRich: boolean;
	minAgeMonths: MinAgeMonths;
	/** An explicit safety warning, e.g. botulism on honey under 12 months. */
	safetyWarning?: string;
	serving: Record<'6m' | '9m' | '12m', ServingTips>;
}

function tips(mash: string, finger?: string): ServingTips {
	return finger ? { mash, finger } : { mash };
}

export const DEFAULT_FIRST_FOODS_CATALOG: FirstFood[] = [
	// ── Fruit ────────────────────────────────────────────────────────────
	{ code: 'avocado', name: 'Avocado', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Mash ripe avocado into a smooth spread.'), '9m': tips('Mash with a fork, leaving soft lumps.', 'Spears of ripe avocado'), '12m': tips('Chunky mash with a fork.', 'Avocado slices to self-feed') } },
	{ code: 'banana', name: 'Banana', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Mash until smooth.'), '9m': tips('Mash, leave small lumps.', 'Soft banana halves'), '12m': tips('Fork-mash.', 'Sliced banana coins') } },
	{ code: 'pear', name: 'Pear', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Steam and puree until smooth.'), '9m': tips('Steam and mash.', 'Soft steamed pear wedges'), '12m': tips('Mash of soft pear.', 'Ripe pear slices') } },
	{ code: 'apple', name: 'Apple', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cook and puree until smooth (raw apple is too hard).'), '9m': tips('Steam and mash.', 'Grated soft apple'), '12m': tips('Unsweetened applesauce.', 'Very thin raw slices (no skin)') } },
	{ code: 'peach', name: 'Peach', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Steam, skin, and puree.'), '9m': tips('Ripe, peeled, and mashed.', 'Soft ripe peach wedges'), '12m': tips('Diced ripe peach.', 'Peach slices (skin removed)') } },
	{ code: 'plum', name: 'Plum', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Steam, skin, and puree.'), '9m': tips('Peeled and mashed.'), '12m': tips('Diced soft plum.', 'Soft plum wedges (skin removed)') } },
	{ code: 'mango', name: 'Mango', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Puree ripe mango.'), '9m': tips('Mash.', 'Ripe mango spears'), '12m': tips('Diced.', 'Mango cubes') } },
	{ code: 'papaya', name: 'Papaya', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Mash ripe papaya, seeds removed.'), '9m': tips('Mash.', 'Soft papaya wedges'), '12m': tips('Diced.', 'Papaya cubes') } },
	{ code: 'watermelon', name: 'Watermelon', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Puree seedless watermelon.'), '9m': tips('Mash, seeds removed.', 'Seedless wedges to gnaw'), '12m': tips('Diced seedless.', 'Cubes with seeds picked out') } },
	{ code: 'blueberries', name: 'Blueberries', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Smush or puree (whole ones are a choking hazard).'), '9m': tips('Smushed or quartered.'), '12m': tips('Quartered.', 'Cut into small pieces') } },
	{ code: 'strawberries', name: 'Strawberries', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Puree.'), '9m': tips('Mash.'), '12m': tips('Diced.', 'Soft ripe slices') } },
	{ code: 'raspberries', name: 'Raspberries', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Mash or puree.'), '9m': tips('Mash.'), '12m': tips('Lightly smushed.', 'Whole soft raspberries') } },
	{ code: 'kiwi', name: 'Kiwi', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Puree ripe kiwi.'), '9m': tips('Mash.', 'Soft kiwi wedges'), '12m': tips('Diced.', 'Kiwi chunks') } },
	{ code: 'cherries', name: 'Cherries', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 12, safetyWarning: 'Pits are a serious choking hazard — remove every pit before serving.', serving: { '6m': tips('Not recommended under 12 months (hard skin and pit).'), '9m': tips('Not recommended under 12 months (hard skin and pit).'), '12m': tips('Very finely chopped, pits removed.', 'Quartered, pits removed') } },
	{ code: 'grapes', name: 'Grapes', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 12, safetyWarning: 'Whole grapes are a choking hazard — always quarter lengthwise.', serving: { '6m': tips('Not recommended under 12 months (round, skin, choking risk).'), '9m': tips('Not recommended under 12 months (round, skin, choking risk).'), '12m': tips('Peeled and quartered lengthwise.', 'Quartered lengthwise') } },
	{ code: 'oranges', name: 'Oranges', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (acidity can sting).'), '9m': tips('Segments with membrane and pith removed, finely chopped.'), '12m': tips('Finely chopped.', 'Soft, membrane-free segments') } },
	{ code: 'melon', name: 'Cantaloupe', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Puree ripe cantaloupe.'), '9m': tips('Mash.', 'Soft ripe wedges'), '12m': tips('Diced.', 'Bite-size pieces') } },
	{ code: 'prunes', name: 'Prunes', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Soak and puree.'), '9m': tips('Stewed and mashed.'), '12m': tips('Stewed and chopped.', 'Soft prune pieces') } },
	{ code: 'pineapple', name: 'Pineapple', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (acidity).'), '9m': tips('Cooked and mashed (raw can sting).'), '12m': tips('Small soft pieces.', 'Very soft, small pieces') } },

	// ── Vegetable ────────────────────────────────────────────────────────
	{ code: 'sweet_potato', name: 'Sweet potato', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Bake or steam and puree.'), '9m': tips('Mash.', 'Soft roasted wedges'), '12m': tips('Chunky mash.', 'Soft roasted pieces') } },
	{ code: 'carrot', name: 'Carrot', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Steam very soft and puree.'), '9m': tips('Steam soft and mash.', 'Very soft steamed sticks'), '12m': tips('Soft cooked pieces.', 'Soft steamed pieces') } },
	{ code: 'broccoli', name: 'Broccoli', group: 'vegetable', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Steam florets very soft and puree.'), '9m': tips('Steam and mash.', 'Very soft florets to self-feed'), '12m': tips('Soft florets.', 'Soft steamed florets') } },
	{ code: 'cauliflower', name: 'Cauliflower', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Steam soft and puree.'), '9m': tips('Steam and mash.', 'Very soft florets'), '12m': tips('Soft florets.', 'Soft steamed florets') } },
	{ code: 'peas', name: 'Peas', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Steam and puree.'), '9m': tips('Steam and smush (whole peas are a choking risk).'), '12m': tips('Slightly smushed.', 'Flattened or smushed peas') } },
	{ code: 'green_beans', name: 'Green beans', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Steam very soft and puree.'), '9m': tips('Steam and chop.', 'Very soft whole beans'), '12m': tips('Soft chopped beans.', 'Soft beans to hold') } },
	{ code: 'spinach', name: 'Spinach', group: 'vegetable', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Steam until wilted and puree.'), '9m': tips('Wilted and finely chopped, mixed in.'), '12m': tips('Chopped and folded into dishes.', 'Wilted pieces') } },
	{ code: 'zucchini', name: 'Zucchini', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Steam soft and puree.'), '9m': tips('Steam and mash.', 'Soft steamed sticks'), '12m': tips('Soft cooked pieces.', 'Soft steamed pieces') } },
	{ code: 'butternut_squash', name: 'Butternut squash', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Roast soft and puree.'), '9m': tips('Mash.', 'Soft roasted wedges'), '12m': tips('Chunky mash.', 'Soft pieces') } },
	{ code: 'pumpkin', name: 'Pumpkin', group: 'vegetable', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Roast and puree.'), '9m': tips('Mash.', 'Soft roasted pieces'), '12m': tips('Chunky mash.', 'Soft pieces') } },
	{ code: 'beetroot', name: 'Beetroot', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Roast soft and puree.'), '9m': tips('Mash.', 'Soft roasted pieces'), '12m': tips('Diced.', 'Soft pieces') } },
	{ code: 'corn', name: 'Sweetcorn', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (whole kernels are a choking risk).'), '9m': tips('Cooked and smushed, or creamed.'), '12m': tips('Creamed or well-smushed.', 'Smushed kernels') } },
	{ code: 'tomato', name: 'Tomato', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (acidity).'), '9m': tips('Skin removed, cooked and mashed.'), '12m': tips('Diced, skin removed.', 'Small soft pieces') } },
	{ code: 'cucumber', name: 'Cucumber', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (hard and watery).'), '9m': tips('Peeled and grated.'), '12m': tips('Peeled and diced.', 'Peeled spears') } },
	{ code: 'bell_pepper', name: 'Bell pepper', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Cooked and pureed.'), '9m': tips('Cooked and finely chopped.'), '12m': tips('Cooked strips.', 'Very soft cooked strips') } },
	{ code: 'kale', name: 'Kale', group: 'vegetable', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Steam thoroughly and puree.'), '9m': tips('Wilted and finely chopped.'), '12m': tips('Chopped, folded into dishes.', 'Wilted pieces') } },
	{ code: 'asparagus', name: 'Asparagus', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Steam very soft and puree.'), '9m': tips('Soft tips only, chopped.'), '12m': tips('Soft tips.', 'Soft steamed tips') } },
	{ code: 'onion', name: 'Onion', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cooked until sweet and pureed into a dish.'), '9m': tips('Cooked and finely chopped.'), '12m': tips('Cooked into dishes.', 'Cooked into dishes') } },
	{ code: 'potato', name: 'White potato', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Boil or steam and puree.'), '9m': tips('Mash.', 'Very soft roasted pieces'), '12m': tips('Mash or soft pieces.', 'Soft pieces') } },
	{ code: 'mushroom', name: 'Mushroom', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Cooked thoroughly and pureed.'), '9m': tips('Cooked and finely chopped.'), '12m': tips('Cooked and chopped.', 'Soft cooked pieces') } },
	{ code: 'leek', name: 'Leek', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cooked very soft and pureed.'), '9m': tips('Cooked and finely chopped.'), '12m': tips('Cooked into dishes.', 'Cooked into dishes') } },

	// ── Grain ────────────────────────────────────────────────────────────
	{ code: 'oatmeal', name: 'Oatmeal', group: 'grain', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cooked and blended smooth, thinned with milk or water.'), '9m': tips('Cooked soft porridge.', 'Soft baked oat fingers'), '12m': tips('Porridge with soft toppings.', 'Soft oat bakes') } },
	{ code: 'fortified_oats', name: 'Fortified infant oats', group: 'grain', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Mixed with breast milk, formula, or water to a smooth spoonable consistency.'), '9m': tips('Thicker porridge.'), '12m': tips('Porridge.', 'Soft oat finger bakes') } },
	{ code: 'rice_cereal', name: 'Iron-fortified rice cereal', group: 'grain', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Mixed smooth with breast milk, formula, or water.'), '9m': tips('Thicker porridge.'), '12m': tips('Porridge.', '—') } },
	{ code: 'rice', name: 'Rice', group: 'grain', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cooked very soft and pureed.'), '9m': tips('Soft cooked rice, mashed.'), '12m': tips('Soft sticky rice, small spoonfuls.', 'Soft rice balls') } },
	{ code: 'quinoa', name: 'Quinoa', group: 'grain', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked soft and pureed.'), '9m': tips('Soft cooked, mashed.'), '12m': tips('Cooked grain.', '—') } },
	{ code: 'pasta', name: 'Pasta', group: 'grain', allergens: ['wheat'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (gluten and texture).'), '9m': tips('Cooked very soft and chopped.'), '12m': tips('Soft pasta pieces.', 'Soft, well-cooked shapes to self-feed') } },
	{ code: 'bread', name: 'Bread', group: 'grain', allergens: ['wheat'], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Soft bread, crusts removed, soaked in milk.'), '9m': tips('Soft bread pieces, crusts removed.', 'Soft bread strips'), '12m': tips('Soft sandwich pieces.', 'Soft bread strips') } },
	{ code: 'barley', name: 'Barley', group: 'grain', allergens: ['wheat'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Cooked very soft and pureed.'), '9m': tips('Soft cooked and mashed.'), '12m': tips('Soft cooked grain.', '—') } },
	{ code: 'couscous', name: 'Couscous', group: 'grain', allergens: ['wheat'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (gluten).'), '9m': tips('Cooked very soft and mashed.'), '12m': tips('Soft cooked.', '—') } },
	{ code: 'millet', name: 'Millet', group: 'grain', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked soft and pureed.'), '9m': tips('Soft cooked and mashed.'), '12m': tips('Soft porridge.', '—') } },
	{ code: 'chickpea_pasta', name: 'Chickpea pasta', group: 'grain', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (texture).'), '9m': tips('Cooked very soft and chopped.'), '12m': tips('Soft pasta pieces.', 'Soft shapes to self-feed') } },
	{ code: 'teff', name: 'Teff', group: 'grain', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked into a soft porridge and pureed.'), '9m': tips('Soft porridge.'), '12m': tips('Soft porridge.', '—') } },

	// ── Protein ──────────────────────────────────────────────────────────
	{ code: 'chicken', name: 'Chicken', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked thoroughly and pureed with broth.'), '9m': tips('Cooked and finely shredded or minced.'), '12m': tips('Small soft pieces.', 'Very soft shredded pieces') } },
	{ code: 'turkey', name: 'Turkey', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked thoroughly and pureed with broth.'), '9m': tips('Cooked and finely minced.'), '12m': tips('Small soft pieces.', 'Very soft pieces') } },
	{ code: 'beef', name: 'Beef', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked thoroughly and pureed with broth.'), '9m': tips('Cooked and finely minced.'), '12m': tips('Very soft small pieces.', 'Very soft pieces') } },
	{ code: 'lamb', name: 'Lamb', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked thoroughly and pureed.'), '9m': tips('Cooked and finely minced.'), '12m': tips('Very soft pieces.', 'Very soft pieces') } },
	{ code: 'pork', name: 'Pork', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Cooked thoroughly and pureed.'), '9m': tips('Cooked and finely minced.'), '12m': tips('Very soft pieces.', 'Very soft pieces') } },
	{ code: 'egg_yolk', name: 'Egg yolk', group: 'protein', allergens: ['egg'], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Hard-cooked yolk mashed.'), '9m': tips('Hard-cooked yolk mashed.'), '12m': tips('Scrambled yolk.', 'Soft yolk pieces') } },
	{ code: 'egg', name: 'Egg (whole)', group: 'protein', allergens: ['egg'], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Well-cooked and finely mashed (no runny parts).'), '9m': tips('Scrambled, well-cooked.', 'Soft scrambled pieces'), '12m': tips('Scrambled or chopped.', 'Soft omelette strips') } },
	{ code: 'lentils', name: 'Lentils', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked until very soft and pureed.'), '9m': tips('Soft cooked and mashed.'), '12m': tips('Soft cooked.', 'Soft patties') } },
	{ code: 'cod', name: 'Cod', group: 'protein', allergens: ['fish'], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cooked until flaking, boned, pureed.'), '9m': tips('Cooked, boned, and flaked.'), '12m': tips('Flaked with no bones.', 'Soft flakes') } },
	{ code: 'salmon', name: 'Salmon', group: 'protein', allergens: ['fish'], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked until flaking, boned, pureed.'), '9m': tips('Cooked, boned, and flaked.'), '12m': tips('Flaked with no bones.', 'Soft flakes') } },
	{ code: 'tuna', name: 'Tuna', group: 'protein', allergens: ['fish'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Cooked fresh and pureed (limit for mercury).'), '9m': tips('Cooked fresh and flaked.'), '12m': tips('Flaked, in small amounts.', 'Soft flakes') } },
	{ code: 'sardines', name: 'Sardines', group: 'protein', allergens: ['fish'], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Boneless and mashed (watch the salt).'), '9m': tips('Boneless and mashed.'), '12m': tips('Boneless pieces.', 'Soft pieces') } },
	{ code: 'tofu', name: 'Tofu', group: 'protein', allergens: ['soy'], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Silken tofu blended smooth.'), '9m': tips('Soft tofu mashed.', 'Soft tofu cubes'), '12m': tips('Soft cubes.', 'Soft cubes to self-feed') } },

	// ── Dairy ────────────────────────────────────────────────────────────
	{ code: 'plain_yogurt', name: 'Plain yogurt', group: 'dairy', allergens: ['milk'], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Whole-milk plain yogurt, a spoonful.'), '9m': tips('Yogurt with soft fruit.'), '12m': tips('Yogurt.', 'Preloaded spoon') } },
	{ code: 'cheese', name: 'Cheese (pasteurized)', group: 'dairy', allergens: ['milk'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (salt and texture).'), '9m': tips('Soft pasteurized cheese, melted or mashed.'), '12m': tips('Small soft pieces.', 'Thin pieces or shredded pasteurized cheese') } },
	{ code: 'cow_milk', name: "Cow's milk (as drink)", group: 'dairy', allergens: ['milk'], ironRich: false, minAgeMonths: 12, safetyWarning: 'Do not give cow\'s milk as a drink before 12 months — it lacks the iron and nutrients an infant needs and can strain young kidneys.', serving: { '6m': tips('Only in cooking, not as a drink.'), '9m': tips('Only in cooking, not as a drink.'), '12m': tips('Whole milk as a drink in a cup.', '—') } },
	{ code: 'kefir', name: 'Kefir (plain)', group: 'dairy', allergens: ['milk'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months.'), '9m': tips('Plain, small spoonfuls.'), '12m': tips('Plain kefir.', '—') } },

	// ── Legume ───────────────────────────────────────────────────────────
	{ code: 'black_beans', name: 'Black beans', group: 'legume', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked very soft, skinned, and pureed.'), '9m': tips('Cooked soft and mashed.'), '12m': tips('Soft cooked whole beans (slightly smushed).', 'Smushed beans') } },
	{ code: 'chickpeas', name: 'Chickpeas', group: 'legume', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Skinned and pureed, or smooth hummus.'), '9m': tips('Soft cooked and mashed.'), '12m': tips('Soft cooked, smushed.', 'Smushed chickpeas') } },
	{ code: 'kidney_beans', name: 'Kidney beans', group: 'legume', allergens: [], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Cooked until very soft and pureed.'), '9m': tips('Cooked soft and mashed.'), '12m': tips('Soft cooked whole beans (smushed).', 'Smushed beans') } },
	{ code: 'edamame', name: 'Edamame (soybeans)', group: 'legume', allergens: ['soy'], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (soy allergen and texture).'), '9m': tips('Shelled, cooked, and mashed.'), '12m': tips('Shelled, cooked, smushed.', 'Smushed edamame') } },
	{ code: 'white_beans', name: 'White beans', group: 'legume', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked very soft and pureed.'), '9m': tips('Soft cooked and mashed.'), '12m': tips('Soft cooked, smushed.', 'Smushed beans') } },

	// ── Nut & seed ───────────────────────────────────────────────────────
	{ code: 'peanut_butter', name: 'Peanut butter', group: 'nut_seed', allergens: ['peanut'], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Very thin and smooth, no lumps — never a spoon of thick peanut butter. Offer once other solids are established.'), '9m': tips('Thinned in yogurt or oatmeal.'), '12m': tips('Thin spread on soft bread (no thick clumps).') } },
	{ code: 'almond_butter', name: 'Almond butter', group: 'nut_seed', allergens: ['tree_nut'], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Very thin and smooth, no lumps.'), '9m': tips('Thinned in yogurt or oatmeal.'), '12m': tips('Thin spread on soft bread.') } },
	{ code: 'cashew_butter', name: 'Cashew butter', group: 'nut_seed', allergens: ['tree_nut'], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Very thin and smooth.'), '9m': tips('Thinned in yogurt or oatmeal.'), '12m': tips('Thin spread on soft bread.') } },
	{ code: 'tahini', name: 'Tahini (sesame paste)', group: 'nut_seed', allergens: ['sesame'], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Smooth, thinned — a way to introduce sesame.'), '9m': tips('Stirred into purees.'), '12m': tips('In dips and sauces.') } },
	{ code: 'chia_seeds', name: 'Chia seeds', group: 'nut_seed', allergens: [], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (fine seed, texture).'), '9m': tips('Soaked (never dry) and stirred in.'), '12m': tips('Soaked chia pudding.', '—') } },
	{ code: 'flaxseed', name: 'Ground flaxseed', group: 'nut_seed', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Finely ground (never whole seeds) stirred into purees.'), '9m': tips('Stirred into porridge.'), '12m': tips('In baking and porridge.', '—') } },
	{ code: 'hemp_seeds', name: 'Hemp hearts', group: 'nut_seed', allergens: [], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Blended into purees.'), '9m': tips('Stirred into yogurt.'), '12m': tips('Sprinkled on soft foods.', '—') } },
	{ code: 'sunflower_seed_butter', name: 'Sunflower seed butter', group: 'nut_seed', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Thin and smooth (nut-free alternative).'), '9m': tips('Thinned on soft foods.'), '12m': tips('Thin spread on bread.') } },

	// ── Herb & spice ─────────────────────────────────────────────────────
	{ code: 'cinnamon', name: 'Cinnamon', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('A light pinch stirred into foods.'), '9m': tips('Light dusting.'), '12m': tips('In baking and porridge.') } },
	{ code: 'basil', name: 'Basil', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Finely chopped into purees.'), '9m': tips('Chopped and mixed in.'), '12m': tips('In sauces.', '—') } },
	{ code: 'ginger', name: 'Ginger', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('A tiny amount cooked into food.'), '9m': tips('Cooked into dishes.'), '12m': tips('Cooked into dishes.', '—') } },
	{ code: 'parsley', name: 'Parsley', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Finely chopped into purees.'), '9m': tips('Chopped and mixed in.'), '12m': tips('In sauces.', '—') } },
	{ code: 'turmeric', name: 'Turmeric', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('A tiny amount cooked into food.'), '9m': tips('Cooked into dishes.'), '12m': tips('In curries and dishes.', '—') } },
	{ code: 'garlic', name: 'Garlic', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('A little, cooked through and pureed.'), '9m': tips('Cooked into dishes.'), '12m': tips('Cooked into dishes.', '—') } },

	// ── Other ────────────────────────────────────────────────────────────
	{ code: 'honey', name: 'Honey', group: 'other', allergens: [], ironRich: false, minAgeMonths: 12, safetyWarning: 'Never give honey before 12 months — infant botulism risk.', serving: { '6m': tips('Do not offer before 12 months.'), '9m': tips('Do not offer before 12 months.'), '12m': tips('A thin drizzle only.', '—') } },
	{ code: 'olive_oil', name: 'Olive oil', group: 'other', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('A tiny drizzle in purees or vegetables.'), '9m': tips('A small amount in cooking.'), '12m': tips('In cooking and dressings.', '—') } },
	{ code: 'coconut', name: 'Coconut', group: 'other', allergens: ['tree_nut'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Coconut milk or cream cooked into dishes.'), '9m': tips('Finely grated and folded in.'), '12m': tips('Small soft pieces.', 'Very small, very soft pieces') } },
	{ code: 'hummus', name: 'Hummus (plain)', group: 'other', allergens: ['sesame'], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Smooth, thinned hummus.'), '9m': tips('Smooth hummus as a dip.'), '12m': tips('Hummus dip.', 'Thin spread') } },
	{ code: 'broth', name: 'Broth (low-salt)', group: 'other', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Small sips or to thin purees.'), '9m': tips('In soups and purees.'), '12m': tips('In soups.', '—') } },
	{ code: 'macadamia_nut', name: 'Macadamia nut', group: 'nut_seed', allergens: ['tree_nut'], ironRich: false, minAgeMonths: 12, safetyWarning: 'Whole nuts are a choking hazard — never serve whole; only smooth butter.', serving: { '6m': tips('Not before 12 months (whole-nut choking risk).'), '9m': tips('Not before 12 months (whole-nut choking risk).'), '12m': tips('Smooth macadamia butter only, thinned.', '—') } },
	{ code: 'walnut', name: 'Walnut', group: 'nut_seed', allergens: ['tree_nut'], ironRich: false, minAgeMonths: 12, safetyWarning: 'Whole nuts are a choking hazard — never serve whole; only smooth butter.', serving: { '6m': tips('Not before 12 months (whole-nut choking risk).'), '9m': tips('Not before 12 months (whole-nut choking risk).'), '12m': tips('Smooth walnut butter only, thinned.', '—') } },
	{ code: 'shrimp', name: 'Shrimp', group: 'protein', allergens: ['shellfish'], ironRich: false, minAgeMonths: 12, safetyWarning: 'Shellfish is a common allergen; serve thoroughly cooked and finely cut.', serving: { '6m': tips('Not before 12 months (shellfish allergen and texture).'), '9m': tips('Not before 12 months (shellfish allergen and texture).'), '12m': tips('Thoroughly cooked, finely chopped.', '—') } },
	{ code: 'crab', name: 'Crab', group: 'protein', allergens: ['shellfish'], ironRich: false, minAgeMonths: 12, safetyWarning: 'Shellfish is a common allergen; serve thoroughly cooked and finely cut.', serving: { '6m': tips('Not before 12 months.'), '9m': tips('Not before 12 months.'), '12m': tips('Thoroughly cooked, finely flaked.', '—') } },
	{ code: 'mackerel', name: 'Mackerel', group: 'protein', allergens: ['fish'], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Cooked fresh and pureed (oil-rich, watch portions).'), '9m': tips('Cooked, boned, and flaked.'), '12m': tips('Flaked with no bones.', 'Soft flakes') } },
	{ code: 'soy_milk', name: 'Soy milk (fortified)', group: 'other', allergens: ['soy'], ironRich: false, minAgeMonths: 12, safetyWarning: 'Offer only as part of a varied diet after 12 months, fortified variety.', serving: { '6m': tips('Not as a drink before 12 months.'), '9m': tips('Not as a drink before 12 months.'), '12m': tips('Fortified soy milk in a cup.', '—') } },
	{ code: 'buckwheat', name: 'Buckwheat', group: 'grain', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cooked soft and pureed.'), '9m': tips('Soft cooked and mashed.'), '12m': tips('Soft cooked grain.', '—') } },
	{ code: 'chia_pudding', name: 'Chia pudding', group: 'other', allergens: [], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months.'), '9m': tips('Well-soaked until fully gelled.'), '12m': tips('Thick pudding.', '—') } },
	{ code: 'tortilla', name: 'Soft tortilla', group: 'grain', allergens: ['wheat'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (gluten and texture).'), '9m': tips('Soft, torn small pieces.'), '12m': tips('Soft pieces with fillings.', 'Soft pieces to self-feed') } },
	{ code: 'corn_flour_porridge', name: 'Maize porridge', group: 'grain', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cooked smooth with milk or water.'), '9m': tips('Thicker porridge.'), '12m': tips('Porridge.', '—') } },
	{ code: 'apricot', name: 'Apricot', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Cooked, skinned, and pureed.'), '9m': tips('Soft, skinned, and mashed.', 'Soft wedges, skin removed'), '12m': tips('Diced soft apricot.', 'Soft pieces') } },
	{ code: 'blackberries', name: 'Blackberries', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Mash or puree.'), '9m': tips('Mash, seeds aside.'), '12m': tips('Lightly smushed.', 'Whole soft berries') } },
	{ code: 'cranberries', name: 'Cranberries', group: 'fruit', allergens: [], ironRich: false, minAgeMonths: 12, serving: { '6m': tips('Not before 12 months (tart and astringent).'), '9m': tips('Not before 12 months (tart and astringent).'), '12m': tips('Cooked into a sauce, lightly sweetened.', '—') } },
	{ code: 'dates', name: 'Dates', group: 'fruit', allergens: [], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (stickiness).'), '9m': tips('Finely chopped, stirred into foods.', '—'), '12m': tips('Finely chopped, stirred in.', '—') } },
	{ code: 'goat_meat', name: 'Goat', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Cooked thoroughly and pureed.'), '9m': tips('Cooked and finely minced.'), '12m': tips('Very soft pieces.', 'Very soft pieces') } },
	{ code: 'duck', name: 'Duck', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 9, serving: { '6m': tips('Cooked thoroughly and pureed.'), '9m': tips('Cooked and finely minced.'), '12m': tips('Very soft pieces.', 'Very soft pieces') } },
	{ code: 'rabbit', name: 'Rabbit', group: 'protein', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked thoroughly and pureed.'), '9m': tips('Cooked and finely minced.'), '12m': tips('Very soft pieces.', 'Very soft pieces') } },
	{ code: 'pinto_beans', name: 'Pinto beans', group: 'legume', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked very soft and pureed.'), '9m': tips('Soft cooked and mashed.'), '12m': tips('Soft cooked, smushed.', 'Smushed beans') } },
	{ code: 'split_peas', name: 'Split peas', group: 'legume', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked into mush and pureed.'), '9m': tips('Soft soup.'), '12m': tips('Thick soft soup.', '—') } },
	{ code: 'green_lentils', name: 'Green lentils', group: 'legume', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked very soft and pureed.'), '9m': tips('Soft cooked and mashed.'), '12m': tips('Soft cooked.', 'Soft patties') } },
	{ code: 'cottage_cheese', name: 'Cottage cheese', group: 'dairy', allergens: ['milk'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (salt).'), '9m': tips('Low-salt, small spoonfuls.'), '12m': tips('Small spoonfuls.', '—') } },
	{ code: 'ricotta', name: 'Ricotta', group: 'dairy', allergens: ['milk'], ironRich: false, minAgeMonths: 6, serving: { '6m': tips('Smooth ricotta, spoonable.'), '9m': tips('Spread on soft bread.'), '12m': tips('In soft dishes.', '—') } },
	{ code: 'mozzarella', name: 'Mozzarella (pasteurized)', group: 'dairy', allergens: ['milk'], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months.'), '9m': tips('Melted or small soft pieces.'), '12m': tips('Small soft pieces.', 'Small soft pieces') } },
	{ code: 'eggplant', name: 'Eggplant', group: 'vegetable', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Cooked very soft and pureed.'), '9m': tips('Cooked soft and mashed.'), '12m': tips('Soft cooked pieces.', 'Soft pieces') } },
	{ code: 'cardamom', name: 'Cardamom', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('A tiny pinch ground into food.'), '9m': tips('Ground into dishes.'), '12m': tips('In baking and porridge.', '—') } },
	{ code: 'nutmeg', name: 'Nutmeg', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('A tiny pinch ground into food.'), '9m': tips('Ground into dishes.'), '12m': tips('In baking.', '—') } },
	{ code: 'rosemary', name: 'Rosemary', group: 'herb_spice', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Cooked into a dish then removed.'), '9m': tips('Finely chopped, cooked in.'), '12m': tips('Cooked into dishes.', '—') } },
	{ code: 'amaranth', name: 'Amaranth', group: 'grain', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked soft and pureed.'), '9m': tips('Soft porridge.'), '12m': tips('Soft porridge.', '—') } },
	{ code: 'sorghum', name: 'Sorghum', group: 'grain', allergens: [], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked very soft and pureed.'), '9m': tips('Soft porridge.'), '12m': tips('Soft cooked grain.', '—') } },
	{ code: 'wheat_porridge', name: 'Wheat porridge (cream of wheat)', group: 'grain', allergens: ['wheat'], ironRich: true, minAgeMonths: 6, serving: { '6m': tips('Cooked smooth with milk or water.'), '9m': tips('Thicker porridge.'), '12m': tips('Porridge.', '—') } },
	{ code: 'smoothie', name: 'Fruit smoothie (thin)', group: 'other', allergens: [], ironRich: false, minAgeMonths: 9, serving: { '6m': tips('Not before 9 months (portion/sugar).'), '9m': tips('Thick, spoonable, unsweetened.'), '12m': tips('Thick smoothie in a cup.', '—') } },
];

export const FIRST_FOODS_BY_CODE: Record<string, FirstFood> = Object.fromEntries(
	DEFAULT_FIRST_FOODS_CATALOG.map((f) => [f.code, f]),
);

export function majorAllergenLabel(id: MajorAllergen): string {
	return id
		.split('_')
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1))
		.join(' ');
}